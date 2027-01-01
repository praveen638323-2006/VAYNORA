from datetime import datetime, timezone
import json
import logging
import threading
import time
from uuid import uuid4

from extensions import db
from models import ConversationMember, User
from services.redis_service import get_redis_client, key_name

logger = logging.getLogger("vaynora.presence")

SESSION_TTL_SECONDS = 3600
TYPING_TTL_SECONDS = 15

# Fallback single-process in-memory state (used ONLY when REDIS_URL is not configured)
_state_lock = threading.RLock()
_connected_sids = {}
_user_sids = {}
_typing_sids = {}
_rate_buckets = {}


def user_room_name(user_id):
    return f"user:{user_id}"


def _sid_key(sid):
    return key_name("presence", "sid", sid)


def _user_sids_key(user_id):
    return key_name("presence", "user", int(user_id), "sids")


def _online_users_key():
    return key_name("presence", "online_users")


def _typing_key(conversation_id, user_id):
    return key_name("typing", int(conversation_id), int(user_id))


def _rate_key(user_id, bucket):
    return key_name("ratelimit", "sock", int(user_id), str(bucket))


def clear_all_presence():
    client = get_redis_client()
    if client is not None:
        try:
            for pattern in (
                key_name("presence", "*"),
                key_name("typing", "*"),
                key_name("ratelimit", "sock", "*"),
            ):
                keys = list(client.scan_iter(match=pattern, count=200))
                if keys:
                    client.delete(*keys)
        except Exception as exc:
            logger.warning("Redis clear_all_presence failed (%s)", type(exc).__name__)
    with _state_lock:
        _connected_sids.clear()
        _user_sids.clear()
        _typing_sids.clear()
        _rate_buckets.clear()


def get_connected_user(sid):
    client = get_redis_client()
    if client is not None:
        try:
            raw = client.get(_sid_key(sid))
            if raw:
                return json.loads(raw)
        except Exception as exc:
            logger.warning("Redis get_connected_user failed (%s)", type(exc).__name__)
    with _state_lock:
        entry = _connected_sids.get(sid)
        return dict(entry) if entry else None


def _prune_stale_sids_redis(client, user_id):
    """Remove expired SID references using pipelined checks (avoids N+1 Redis RTTs)."""
    ukey = _user_sids_key(user_id)
    sids = list(client.smembers(ukey))
    if not sids:
        client.srem(_online_users_key(), str(int(user_id)))
        return 0

    pipe = client.pipeline(transaction=False)
    for s in sids:
        pipe.exists(_sid_key(s))
    exists_results = pipe.execute()

    stale = [s for s, alive in zip(sids, exists_results) if not alive]
    remaining = len(sids) - len(stale)
    if stale or remaining == 0:
        clean_pipe = client.pipeline(transaction=True)
        if stale:
            clean_pipe.srem(ukey, *stale)
        if remaining == 0:
            clean_pipe.srem(_online_users_key(), str(int(user_id)))
        clean_pipe.execute()
    return remaining


def is_user_online(user_id):
    uid = int(user_id)
    client = get_redis_client()
    if client is not None:
        try:
            return _prune_stale_sids_redis(client, uid) > 0
        except Exception as exc:
            logger.warning("Redis is_user_online failed (%s)", type(exc).__name__)
    with _state_lock:
        return bool(_user_sids.get(uid))


_ONLINE_IDS_CACHE_TTL_SECONDS = 2.0
_online_ids_cache = {"expires_at": 0.0, "ids": None}


def _invalidate_online_ids_cache():
    _online_ids_cache["expires_at"] = 0.0
    _online_ids_cache["ids"] = None


def get_online_user_ids():
    """Return online user IDs using flat pipelined Redis calls (3 RTTs vs O(N*M) RTTs)."""
    client = get_redis_client()
    if client is not None:
        now = time.monotonic()
        cached_ids = _online_ids_cache.get("ids")
        if cached_ids is not None and now < _online_ids_cache["expires_at"]:
            return set(cached_ids)
        try:
            raw_ids = list(client.smembers(_online_users_key()))
            if not raw_ids:
                _online_ids_cache["ids"] = set()
                _online_ids_cache["expires_at"] = now + _ONLINE_IDS_CACHE_TTL_SECONDS
                return set()

            uids = [int(raw_uid) for raw_uid in raw_ids]

            # RTT 2: fetch all users' SID sets in one pipeline
            sids_pipe = client.pipeline(transaction=False)
            for uid in uids:
                sids_pipe.smembers(_user_sids_key(uid))
            user_sid_sets = sids_pipe.execute()

            # RTT 3: verify liveness of every candidate SID in one pipeline
            sid_pairs = []
            for uid, sids in zip(uids, user_sid_sets):
                for s in sids:
                    sid_pairs.append((uid, s))

            exists_results = []
            if sid_pairs:
                exists_pipe = client.pipeline(transaction=False)
                for _uid, s in sid_pairs:
                    exists_pipe.exists(_sid_key(s))
                exists_results = exists_pipe.execute()

            alive_by_uid = {uid: 0 for uid in uids}
            stale_by_uid = {}
            for (uid, s), alive in zip(sid_pairs, exists_results):
                if alive:
                    alive_by_uid[uid] += 1
                else:
                    stale_by_uid.setdefault(uid, []).append(s)

            active = {uid for uid, count in alive_by_uid.items() if count > 0}
            offline_uids = [uid for uid, count in alive_by_uid.items() if count == 0]

            # Optional RTT 4: prune stale references only when needed
            if stale_by_uid or offline_uids:
                clean_pipe = client.pipeline(transaction=False)
                for uid, stale in stale_by_uid.items():
                    clean_pipe.srem(_user_sids_key(uid), *stale)
                if offline_uids:
                    clean_pipe.srem(_online_users_key(), *(str(u) for u in offline_uids))
                clean_pipe.execute()

            _online_ids_cache["ids"] = set(active)
            _online_ids_cache["expires_at"] = now + _ONLINE_IDS_CACHE_TTL_SECONDS
            return active
        except Exception as exc:
            logger.warning("Redis get_online_user_ids failed (%s)", type(exc).__name__)
    with _state_lock:
        return {uid for uid, sids in _user_sids.items() if sids}


def check_socket_rate_limit(user_id, bucket, max_events, window_seconds):
    """Shared sliding-window rate limiter across all Flask workers (single pipeline RTT)."""
    client = get_redis_client()
    if client is not None:
        now = time.time()
        cutoff = now - float(window_seconds)
        rkey = _rate_key(user_id, bucket)
        member = f"{now:.6f}:{uuid4().hex[:8]}"
        try:
            pipe = client.pipeline(transaction=True)
            pipe.zremrangebyscore(rkey, "-inf", cutoff)
            pipe.zcard(rkey)
            pipe.zadd(rkey, {member: now})
            pipe.expire(rkey, max(5, int(window_seconds) + 5))
            _removed, current_count, _added, _exp = pipe.execute()
            if int(current_count) >= int(max_events):
                try:
                    client.zrem(rkey, member)
                except Exception:
                    pass
                return False
            return True
        except Exception as exc:
            logger.warning("Redis check_socket_rate_limit failed (%s)", type(exc).__name__)
            return True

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


def register_session(sid, user, auth_sid=None, auth_jti=None):
    """Register a socket session and return True if the user transitioned online."""
    payload = {
        "user_id": int(user.id),
        "full_name": user.full_name,
        "email": user.email,
        "auth_sid": auth_sid,
        "auth_jti": auth_jti,
    }
    client = get_redis_client()
    if client is not None:
        try:
            ukey = _user_sids_key(user.id)
            was_online = _prune_stale_sids_redis(client, user.id) > 0
            pipe = client.pipeline(transaction=True)
            pipe.setex(_sid_key(sid), SESSION_TTL_SECONDS, json.dumps(payload))
            pipe.sadd(ukey, sid)
            pipe.expire(ukey, SESSION_TTL_SECONDS * 2)
            pipe.sadd(_online_users_key(), str(int(user.id)))
            pipe.execute()
            _invalidate_online_ids_cache()
            return not was_online
        except Exception as exc:
            logger.warning("Redis register_session failed (%s)", type(exc).__name__)

    with _state_lock:
        _connected_sids[sid] = payload
        sids = _user_sids.setdefault(user.id, set())
        was_online = len(sids) > 0
        sids.add(sid)
        return not was_online


def set_typing_session(sid, conversation_id, user_id, is_typing):
    """Shared ephemeral typing state with automatic short TTL expiration."""
    client = get_redis_client()
    if client is not None:
        try:
            tkey = _typing_key(conversation_id, user_id)
            if is_typing:
                pipe = client.pipeline(transaction=True)
                pipe.sadd(tkey, sid)
                pipe.expire(tkey, TYPING_TTL_SECONDS)
                pipe.execute()
                return True
            client.srem(tkey, sid)
            return client.scard(tkey) > 0
        except Exception as exc:
            logger.warning("Redis set_typing_session failed (%s)", type(exc).__name__)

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
    user_id = None
    became_offline = False
    stopped_typing_convs = []
    handled_by_redis = False

    client = get_redis_client()
    if client is not None:
        try:
            raw = client.get(_sid_key(sid))
            if raw:
                session_user = json.loads(raw)
                user_id = int(session_user["user_id"])
                client.delete(_sid_key(sid))

                # Clear any typing indicators held by this SID
                for tkey in client.scan_iter(match=key_name("typing", "*", user_id), count=100):
                    if client.srem(tkey, sid) and client.scard(tkey) == 0:
                        client.delete(tkey)
                        parts = tkey.split(":")
                        if len(parts) >= 3:
                            try:
                                stopped_typing_convs.append(int(parts[-2]))
                            except ValueError:
                                pass

                ukey = _user_sids_key(user_id)
                client.srem(ukey, sid)
                remaining = _prune_stale_sids_redis(client, user_id)
                became_offline = remaining == 0
                _invalidate_online_ids_cache()
                handled_by_redis = True
        except Exception as exc:
            logger.warning("Redis unregister_session failed (%s)", type(exc).__name__)

    if not handled_by_redis:
        with _state_lock:
            session_user = _connected_sids.pop(sid, None)
            if not session_user:
                return None, False, None, []

            user_id = session_user["user_id"]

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
    if became_offline and user_id is not None:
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
