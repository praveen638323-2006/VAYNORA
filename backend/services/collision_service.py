"""
Agent collision detection tracker (viewing / drafting presence) with:
- Redis TTL-backed shared state for multi-worker consistency when REDIS_URL is enabled.
- Thread-safe process-local fallback for local development / unit tests when Redis is unavailable.
"""
import json
import logging
import threading
import time

from services.redis_service import get_redis_client, key_name

logger = logging.getLogger("vaynora.collision")

VIEWING_TTL_SECONDS = 45.0

_lock = threading.Lock()
# Fallback: {(workspace_id, conversation_id): {user_id: {"sid": str, "full_name": str, "mode": str, "expires_at": float}}}
_viewers = {}


def _redis_bucket_key(workspace_id, conversation_id):
    return key_name("ws_viewers", int(workspace_id), int(conversation_id))


def _redis_user_idx_key(user_id):
    return key_name("ws_viewer_sessions", int(user_id))


def _redis_read_and_prune(client, workspace_id, conversation_id, now_wall):
    bkey = _redis_bucket_key(workspace_id, conversation_id)
    raw_map = client.hgetall(bkey) or {}
    active = []
    expired_fields = []
    for uid_str, raw_val in raw_map.items():
        try:
            info = json.loads(raw_val)
            if float(info.get("expires_at", 0)) <= now_wall:
                expired_fields.append(uid_str)
                continue
            active.append({
                "user_id": int(uid_str),
                "full_name": info.get("full_name", "Agent"),
                "mode": info.get("mode", "viewing"),
            })
        except (ValueError, TypeError):
            expired_fields.append(uid_str)
    if expired_fields:
        client.hdel(bkey, *expired_fields)
    return active


def _prune_unlocked(key, now=None):
    now = now if now is not None else time.monotonic()
    bucket = _viewers.get(key)
    if not bucket:
        return []
    expired = [uid for uid, info in bucket.items() if info["expires_at"] <= now]
    for uid in expired:
        bucket.pop(uid, None)
    if not bucket:
        _viewers.pop(key, None)
        return []
    return [
        {"user_id": uid, "full_name": info["full_name"], "mode": info["mode"]}
        for uid, info in bucket.items()
    ]


def set_agent_viewing(workspace_id, conversation_id, user_id, full_name, sid, mode="viewing", ttl_seconds=VIEWING_TTL_SECONDS):
    ws_id = int(workspace_id)
    conv_id = int(conversation_id)
    uid = int(user_id)
    safe_mode = "drafting" if str(mode).lower() == "drafting" else "viewing"
    ttl = max(1, int(ttl_seconds))

    client = get_redis_client()
    if client is not None:
        try:
            now_wall = time.time()
            bkey = _redis_bucket_key(ws_id, conv_id)
            ukey = _redis_user_idx_key(uid)
            payload = json.dumps({
                "sid": str(sid or ""),
                "full_name": str(full_name or "Agent"),
                "mode": safe_mode,
                "expires_at": now_wall + float(ttl_seconds),
            })
            pipe = client.pipeline(transaction=True)
            pipe.hset(bkey, str(uid), payload)
            pipe.expire(bkey, ttl + 15)
            pipe.sadd(ukey, f"{ws_id}:{conv_id}")
            pipe.expire(ukey, ttl + 60)
            pipe.execute()
            return _redis_read_and_prune(client, ws_id, conv_id, now_wall)
        except Exception as exc:
            logger.warning("Redis set_agent_viewing fallback (%s)", type(exc).__name__)

    key = (ws_id, conv_id)
    now = time.monotonic()
    with _lock:
        bucket = _viewers.setdefault(key, {})
        bucket[uid] = {
            "sid": str(sid or ""),
            "full_name": str(full_name or "Agent"),
            "mode": safe_mode,
            "expires_at": now + float(ttl_seconds),
        }
        return _prune_unlocked(key, now)


def remove_agent_viewing(workspace_id, conversation_id, user_id):
    ws_id = int(workspace_id)
    conv_id = int(conversation_id)
    uid = int(user_id)

    client = get_redis_client()
    if client is not None:
        try:
            bkey = _redis_bucket_key(ws_id, conv_id)
            ukey = _redis_user_idx_key(uid)
            pipe = client.pipeline(transaction=True)
            pipe.hdel(bkey, str(uid))
            pipe.srem(ukey, f"{ws_id}:{conv_id}")
            pipe.execute()
            return _redis_read_and_prune(client, ws_id, conv_id, time.time())
        except Exception as exc:
            logger.warning("Redis remove_agent_viewing fallback (%s)", type(exc).__name__)

    key = (ws_id, conv_id)
    with _lock:
        bucket = _viewers.get(key)
        if bucket:
            bucket.pop(uid, None)
        return _prune_unlocked(key)


def cleanup_agent_viewing_for_user(user_id, sid=None):
    """Remove viewing/drafting entries for a disconnected user/session.
    Returns list of (workspace_id, conversation_id, remaining_viewers)."""
    uid = int(user_id)
    affected = []

    client = get_redis_client()
    if client is not None:
        try:
            now_wall = time.time()
            ukey = _redis_user_idx_key(uid)
            refs = client.smembers(ukey) or set()
            for ref in refs:
                try:
                    ws_s, conv_s = str(ref).split(":", 1)
                    ws_id, conv_id = int(ws_s), int(conv_s)
                except (ValueError, TypeError):
                    continue
                bkey = _redis_bucket_key(ws_id, conv_id)
                raw = client.hget(bkey, str(uid))
                if not raw:
                    client.srem(ukey, ref)
                    continue
                info = json.loads(raw)
                if sid is None or info.get("sid") == str(sid):
                    client.hdel(bkey, str(uid))
                    client.srem(ukey, ref)
                    affected.append((ws_id, conv_id, _redis_read_and_prune(client, ws_id, conv_id, now_wall)))
            return affected
        except Exception as exc:
            logger.warning("Redis cleanup_agent_viewing fallback (%s)", type(exc).__name__)

    now = time.monotonic()
    with _lock:
        for key in list(_viewers.keys()):
            bucket = _viewers.get(key, {})
            entry = bucket.get(uid)
            if entry and (sid is None or entry.get("sid") == str(sid)):
                bucket.pop(uid, None)
                remaining = _prune_unlocked(key, now)
                affected.append((key[0], key[1], remaining))
    return affected


def get_active_viewers(workspace_id, conversation_id):
    ws_id = int(workspace_id)
    conv_id = int(conversation_id)
    client = get_redis_client()
    if client is not None:
        try:
            return _redis_read_and_prune(client, ws_id, conv_id, time.time())
        except Exception as exc:
            logger.warning("Redis get_active_viewers fallback (%s)", type(exc).__name__)

    with _lock:
        return _prune_unlocked((ws_id, conv_id))


def clear_all_viewers():
    with _lock:
        _viewers.clear()
