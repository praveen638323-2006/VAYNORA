from datetime import datetime, timezone
import threading
import time

from extensions import db
from models import ConversationMember, User

# Thread-safe in-memory session, typing, and rate-limit state (single-process)
_state_lock = threading.RLock()
_connected_sids = {}
_user_sids = {}
# Ephemeral typing state: (conversation_id, user_id) -> set of SIDs (no DB writes)
_typing_sids = {}
# Sliding-window timestamps: (user_id, bucket) -> list[float]
_rate_buckets = {}


def user_room_name(user_id):
    return f"user:{user_id}"


def clear_all_presence():
    with _state_lock:
        _connected_sids.clear()
        _user_sids.clear()
        _typing_sids.clear()
        _rate_buckets.clear()


def get_connected_user(sid):
    with _state_lock:
        entry = _connected_sids.get(sid)
        return dict(entry) if entry else None


def is_user_online(user_id):
    with _state_lock:
        return bool(_user_sids.get(int(user_id)))


def get_online_user_ids():
    with _state_lock:
        return {uid for uid, sids in _user_sids.items() if sids}


def check_socket_rate_limit(user_id, bucket, max_events, window_seconds):
    """Return True if the event is within rate limits, False if throttled."""
    now = time.monotonic()
    cutoff = now - window_seconds
    key = (int(user_id), str(bucket))

    with _state_lock:
        timestamps = _rate_buckets.get(key)
        if timestamps is None:
            _rate_buckets[key] = [now]
            return True

        recent = [ts for ts in timestamps if ts > cutoff]
        if len(recent) >= max_events:
            _rate_buckets[key] = recent
            return False

        recent.append(now)
        _rate_buckets[key] = recent
        return True


def register_session(sid, user):
    """Register a socket session and return True if the user transitioned online."""
    with _state_lock:
        _connected_sids[sid] = {
            "user_id": user.id,
            "full_name": user.full_name,
            "email": user.email,
        }
        sids = _user_sids.setdefault(user.id, set())
        was_online = len(sids) > 0
        sids.add(sid)
        return not was_online


def set_typing_session(sid, conversation_id, user_id, is_typing):
    key = (int(conversation_id), int(user_id))
    with _state_lock:
        if is_typing:
            _typing_sids.setdefault(key, set()).add(sid)
            return True
        sids = _typing_sids.get(key)
        if not sids:
            return False
        sids.discard(sid)
        if not sids:
            _typing_sids.pop(key, None)
            return False
        return True


def unregister_session(sid):
    """
    Remove a socket session and clean up ephemeral typing/rate-limit state.
    Returns (user_id, became_offline, last_seen_at_iso, stopped_typing_conv_ids).
    """
    with _state_lock:
        session_user = _connected_sids.pop(sid, None)
        if not session_user:
            return None, False, None, []

        user_id = session_user["user_id"]
        stopped_typing_convs = []

        for key in list(_typing_sids.keys()):
            conv_id, uid = key
            if uid == user_id:
                sids = _typing_sids[key]
                if sid in sids:
                    sids.discard(sid)
                    if not sids:
                        _typing_sids.pop(key, None)
                        stopped_typing_convs.append(conv_id)

        user_sid_set = _user_sids.get(user_id)
        if user_sid_set:
            user_sid_set.discard(sid)
            if not user_sid_set:
                _user_sids.pop(user_id, None)

        became_offline = not bool(_user_sids.get(user_id))
        if became_offline:
            for rate_key in [k for k in _rate_buckets if k[0] == user_id]:
                _rate_buckets.pop(rate_key, None)

    last_seen_at_iso = None
    if became_offline:
        user = db.session.get(User, user_id)
        if user:
            now = datetime.now(timezone.utc)
            user.last_seen_at = now
            try:
                db.session.commit()
                last_seen_at_iso = now.isoformat()
            except Exception:
                db.session.rollback()

    return user_id, became_offline, last_seen_at_iso, stopped_typing_convs


def get_peer_user_ids(user_id):
    """Return distinct user IDs sharing at least one conversation with user_id."""
    conv_ids_subq = (
        db.session.query(ConversationMember.conversation_id)
        .filter(ConversationMember.user_id == user_id)
        .subquery()
    )
    rows = (
        db.session.query(ConversationMember.user_id)
        .filter(
            ConversationMember.conversation_id.in_(db.select(conv_ids_subq.c.conversation_id)),
            ConversationMember.user_id != user_id,
        )
        .distinct()
        .all()
    )
    return [row[0] for row in rows]


def broadcast_presence(socketio, user_id, is_online, last_seen_at_iso=None):
    """Emit presence_update only to peers sharing a conversation and the user's own sessions."""
    peer_ids = get_peer_user_ids(user_id)
    payload = {
        "user_id": user_id,
        "is_online": is_online,
        "last_seen_at": last_seen_at_iso,
    }
    for target_uid in set(peer_ids + [user_id]):
        socketio.emit("presence_update", payload, to=user_room_name(target_uid))
