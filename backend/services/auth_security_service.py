from datetime import datetime, timedelta, timezone
from uuid import uuid4

from services.redis_service import get_redis_client, key_name
import hashlib
import hmac
import math
import re
import secrets
import threading
import time

from flask import current_app
from flask_jwt_extended import (
    create_access_token,
    create_refresh_token,
    decode_token,
    get_jti,
)

from extensions import db
from models import RevokedToken, User, UserSession

_COMMON_WEAK_PASSWORDS = frozenset({
    "password",
    "password123",
    "password1234",
    "12345678",
    "123456789",
    "1234567890",
    "qwerty123",
    "admin123",
    "letmein123",
    "welcome123",
})

# Thread-safe in-memory rate-limit & brute-force tracking (single-process worker)
_rate_lock = threading.RLock()
_attempt_windows = {}
_login_lockouts = {}

# Short-TTL cache for valid (non-revoked) JWT checks to avoid 2 DB round trips per API call.
# Immediately invalidated on every revoke/logout/rotation. Set JWT_REVOCATION_CACHE_TTL_SECONDS=0 to disable.
_revocation_cache_lock = threading.RLock()
_valid_jwt_cache = {}


def invalidate_jwt_revocation_cache(jti_hash=None, sid=None):
    with _revocation_cache_lock:
        if jti_hash is None and sid is None:
            _valid_jwt_cache.clear()
            return
        to_remove = [
            key for key in _valid_jwt_cache
            if (jti_hash is not None and key[0] == jti_hash)
            or (sid is not None and key[1] == str(sid))
        ]
        for key in to_remove:
            _valid_jwt_cache.pop(key, None)


def _as_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def hash_token_identifier(raw_value):
    """Return a deterministic lowercase SHA-256 hex digest (64 chars) for opaque tokens or JTIs."""
    return hashlib.sha256(str(raw_value).encode("utf-8")).hexdigest()


def verify_hashed_token(raw_value, stored_hash):
    if not raw_value or not stored_hash:
        return False
    return hmac.compare_digest(hash_token_identifier(raw_value), str(stored_hash))


def validate_password_strength(password):
    """Validate password complexity without storing or logging password material."""
    if not isinstance(password, str):
        return "Password must be text"
    if len(password) < 8:
        return "Password must contain at least 8 characters"
    if len(password) > 128:
        return "Password is too long"
    if not password.strip():
        return "Password cannot be blank"
    if password.strip().lower() in _COMMON_WEAK_PASSWORDS:
        return "Please choose a stronger password that is not easily guessed"

    has_lower = any("a" <= ch <= "z" for ch in password)
    has_upper = any("A" <= ch <= "Z" for ch in password)
    has_digit = any(ch.isdigit() for ch in password)
    has_symbol = any(not ch.isalnum() and not ch.isspace() for ch in password)
    classes_present = sum([has_lower, has_upper, has_digit, has_symbol])
    if classes_present < 2:
        return "Password must include at least two of: uppercase, lowercase, numbers, or symbols"

    return None


def sanitize_device_label(user_agent):
    if not isinstance(user_agent, str):
        return "VAYNORA Client"
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", user_agent).strip()
    if not cleaned:
        return "VAYNORA Client"
    return cleaned[:160]


def get_client_ip(req):
    forwarded = req.headers.get("X-Forwarded-For", "")
    if req.access_route:
        return str(req.access_route[0])[:64]
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return str(req.remote_addr or "127.0.0.1")[:64]


def clear_auth_rate_limits():
    client = get_redis_client()
    if client is not None:
        try:
            keys = list(client.scan_iter(match=key_name("ratelimit", "auth", "*"), count=200))
            if keys:
                client.delete(*keys)
        except Exception:
            pass
    with _rate_lock:
        _attempt_windows.clear()
        _login_lockouts.clear()


def check_rate_limit(scope, key, max_attempts, window_seconds):
    if not current_app.config.get("AUTH_RATE_LIMIT_ENABLED", True):
        return True, 0

    client = get_redis_client()
    if client is not None:
        now_ts = time.time()
        cutoff = now_ts - float(window_seconds)
        rkey = key_name("ratelimit", "auth", "win", scope, str(key))
        member = f"{now_ts:.6f}:{uuid4().hex[:8]}"
        try:
            pipe = client.pipeline(transaction=True)
            pipe.zremrangebyscore(rkey, "-inf", cutoff)
            pipe.zcard(rkey)
            pipe.zadd(rkey, {member: now_ts})
            pipe.expire(rkey, max(5, int(window_seconds) + 5))
            _removed, count, _added, _exp = pipe.execute()
            if int(count) >= int(max_attempts):
                # Undo speculative member insertion and compute retry-after
                clean_pipe = client.pipeline(transaction=False)
                clean_pipe.zrem(rkey, member)
                clean_pipe.zrange(rkey, 0, 0, withscores=True)
                _zrem, oldest = clean_pipe.execute()
                retry_after = (
                    max(1, int(math.ceil(window_seconds - (now_ts - oldest[0][1]))))
                    if oldest
                    else max(1, int(window_seconds))
                )
                return False, retry_after
            return True, 0
        except Exception:
            pass

    now = time.monotonic()
    bucket_key = (scope, str(key))
    with _rate_lock:
        recent = [
            ts for ts in _attempt_windows.get(bucket_key, ())
            if (now - ts) < window_seconds
        ]
        if len(recent) >= max_attempts:
            _attempt_windows[bucket_key] = recent
            retry_after = max(1, int(math.ceil(window_seconds - (now - recent[0]))))
            return False, retry_after

        recent.append(now)
        _attempt_windows[bucket_key] = recent
        return True, 0


def check_login_lockout(client_ip, email):
    if not current_app.config.get("AUTH_RATE_LIMIT_ENABLED", True):
        return False, 0

    normalized_email = (email or "").strip().lower()
    client = get_redis_client()
    if client is not None:
        try:
            pipe = client.pipeline(transaction=False)
            pipe.ttl(key_name("ratelimit", "auth", "lock", "acct_ip", f"{normalized_email}|{client_ip}"))
            pipe.ttl(key_name("ratelimit", "auth", "lock", "acct", normalized_email))
            ttl_acct_ip, ttl_acct = pipe.execute()
            for ttl in (ttl_acct_ip, ttl_acct):
                if ttl and ttl > 0:
                    return True, int(ttl)
            return False, 0
        except Exception:
            pass

    now = time.monotonic()
    with _rate_lock:
        for lock_key in (
            ("acct_ip", f"{normalized_email}|{client_ip}"),
            ("acct", normalized_email),
        ):
            until = _login_lockouts.get(lock_key)
            if until and until > now:
                return True, max(1, int(math.ceil(until - now)))
            if until and until <= now:
                _login_lockouts.pop(lock_key, None)
    return False, 0


def record_login_failure(client_ip, email):
    if not current_app.config.get("AUTH_RATE_LIMIT_ENABLED", True):
        return False, 0

    max_failures = int(current_app.config.get("AUTH_LOGIN_MAX_FAILURES", 5))
    window_seconds = int(current_app.config.get("AUTH_LOGIN_WINDOW_SECONDS", 300))
    lockout_seconds = int(current_app.config.get("AUTH_LOCKOUT_SECONDS", 300))
    normalized_email = (email or "").strip().lower()

    client = get_redis_client()
    if client is not None:
        now_ts = time.time()
        cutoff = now_ts - float(window_seconds)
        fkey = key_name("ratelimit", "auth", "win", "login_fail", f"{normalized_email}|{client_ip}")
        lkey = key_name("ratelimit", "auth", "lock", "acct_ip", f"{normalized_email}|{client_ip}")
        try:
            pipe = client.pipeline(transaction=True)
            pipe.zremrangebyscore(fkey, "-inf", cutoff)
            pipe.zadd(fkey, {f"{now_ts:.6f}:{uuid4().hex[:8]}": now_ts})
            pipe.expire(fkey, max(5, int(window_seconds) + 5))
            pipe.zcard(fkey)
            _r, _a, _e, fail_count = pipe.execute()
            if int(fail_count) >= max_failures:
                client.setex(lkey, max(1, lockout_seconds), "1")
                return True, lockout_seconds
            return False, 0
        except Exception:
            pass

    now = time.monotonic()
    bucket_key = ("login_fail", f"{normalized_email}|{client_ip}")
    with _rate_lock:
        recent = [
            ts for ts in _attempt_windows.get(bucket_key, ())
            if (now - ts) < window_seconds
        ]
        recent.append(now)
        _attempt_windows[bucket_key] = recent

        if len(recent) >= max_failures:
            _login_lockouts[("acct_ip", f"{normalized_email}|{client_ip}")] = now + lockout_seconds
            return True, lockout_seconds

    return False, 0


def clear_login_failures(client_ip, email):
    normalized_email = (email or "").strip().lower()
    client = get_redis_client()
    if client is not None:
        try:
            client.delete(
                key_name("ratelimit", "auth", "win", "login_fail", f"{normalized_email}|{client_ip}"),
                key_name("ratelimit", "auth", "lock", "acct_ip", f"{normalized_email}|{client_ip}"),
                key_name("ratelimit", "auth", "lock", "acct", normalized_email),
            )
        except Exception:
            pass
    with _rate_lock:
        _attempt_windows.pop(("login_fail", f"{normalized_email}|{client_ip}"), None)
        _login_lockouts.pop(("acct_ip", f"{normalized_email}|{client_ip}"), None)
        _login_lockouts.pop(("acct", normalized_email), None)


def _expires_at_from_payload(payload):
    exp = payload.get("exp")
    if isinstance(exp, (int, float)):
        return datetime.fromtimestamp(exp, tz=timezone.utc)
    return None


def _persist_revoked_jti(jti, token_type, user_id=None, session_id=None, expires_at=None):
    if not jti:
        return
    jti_hash = hash_token_identifier(jti)
    existing = db.session.query(RevokedToken.id).filter_by(jti_hash=jti_hash).first()
    if existing is not None:
        return
    db.session.add(
        RevokedToken(
            jti_hash=jti_hash,
            token_type=token_type,
            user_id=user_id,
            session_id=session_id,
            revoked_at=datetime.now(timezone.utc),
            expires_at=expires_at,
        )
    )


def revoke_jwt_payload(jwt_payload):
    if not isinstance(jwt_payload, dict):
        return
    jti = jwt_payload.get("jti")
    if not jti:
        return
    sub = jwt_payload.get("sub")
    try:
        user_id = int(sub) if sub is not None else None
    except (ValueError, TypeError):
        user_id = None

    _persist_revoked_jti(
        jti=jti,
        token_type=str(jwt_payload.get("type") or "access")[:16],
        user_id=user_id,
        session_id=jwt_payload.get("sid"),
        expires_at=_expires_at_from_payload(jwt_payload),
    )
    invalidate_jwt_revocation_cache(
        jti_hash=hash_token_identifier(jti),
        sid=jwt_payload.get("sid"),
    )


def is_jwt_revoked(jwt_payload):
    """Check both token JTI blocklist and active session validity for HTTP & Socket.IO."""
    if not isinstance(jwt_payload, dict):
        return True

    jti = jwt_payload.get("jti")
    if not jti:
        return True

    jti_hash = hash_token_identifier(jti)
    sid = jwt_payload.get("sid")
    cache_key = (jti_hash, str(sid) if sid else None)

    try:
        cache_ttl = float(current_app.config.get("JWT_REVOCATION_CACHE_TTL_SECONDS", 5.0))
    except Exception:
        cache_ttl = 0.0

    if cache_ttl > 0.0:
        now_mono = time.monotonic()
        with _revocation_cache_lock:
            cached_until = _valid_jwt_cache.get(cache_key)
            if cached_until and cached_until > now_mono:
                return False

    if db.session.query(RevokedToken.id).filter_by(jti_hash=jti_hash).first() is not None:
        return True

    if sid:
        session = db.session.query(UserSession).filter_by(session_id=str(sid)).first()
        if not session or session.revoked_at is not None:
            return True
        now = datetime.now(timezone.utc)
        expires_utc = _as_utc(session.expires_at)
        if expires_utc and expires_utc <= now:
            return True

    if cache_ttl > 0.0:
        now_mono = time.monotonic()
        with _revocation_cache_lock:
            # Bound cache size to prevent unbounded memory growth
            if len(_valid_jwt_cache) > 5000:
                expired_keys = [k for k, v in _valid_jwt_cache.items() if v <= now_mono]
                for k in expired_keys:
                    _valid_jwt_cache.pop(k, None)
                if len(_valid_jwt_cache) > 5000:
                    _valid_jwt_cache.clear()
            _valid_jwt_cache[cache_key] = now_mono + cache_ttl

    return False


def create_user_session_and_tokens(user, ip_address=None, user_agent=None):
    now = datetime.now(timezone.utc)
    session_id = secrets.token_hex(16)
    family_id = secrets.token_hex(16)
    refresh_delta = current_app.config.get("JWT_REFRESH_TOKEN_EXPIRES") or timedelta(days=14)
    expires_at = now + refresh_delta

    access_token = create_access_token(
        identity=str(user.id),
        additional_claims={"sid": session_id},
    )
    refresh_token = create_refresh_token(
        identity=str(user.id),
        additional_claims={"sid": session_id, "fam": family_id},
    )
    refresh_jti = get_jti(refresh_token)

    session = UserSession(
        session_id=session_id,
        user_id=user.id,
        refresh_jti_hash=hash_token_identifier(refresh_jti),
        refresh_family_id=family_id,
        device_label=sanitize_device_label(user_agent),
        ip_address=(ip_address or "")[:64] or None,
        created_at=now,
        last_used_at=now,
        expires_at=expires_at,
    )
    db.session.add(session)
    db.session.commit()

    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "csrf_token": secrets.token_urlsafe(24),
        "session": serialize_user_session(session, current_session_id=session_id),
    }


def rotate_refresh_token(raw_refresh_token, ip_address=None):
    if not isinstance(raw_refresh_token, str) or not raw_refresh_token.strip():
        return None, "Refresh token is required", 401

    try:
        decoded = decode_token(raw_refresh_token.strip())
    except Exception:
        return None, "Invalid or expired refresh token", 401

    if decoded.get("type") != "refresh":
        return None, "Invalid token type; refresh token required", 401

    try:
        user_id = int(decoded.get("sub"))
    except (ValueError, TypeError):
        return None, "Invalid authentication token", 401

    jti = decoded.get("jti")
    sid = decoded.get("sid")
    fam = decoded.get("fam")
    if not jti or not sid:
        return None, "Malformed refresh token", 401

    now = datetime.now(timezone.utc)
    jti_hash = hash_token_identifier(jti)
    session = db.session.query(UserSession).filter_by(session_id=str(sid), user_id=user_id).first()
    if not session:
        _persist_revoked_jti(
            jti=jti,
            token_type="refresh",
            user_id=user_id,
            session_id=sid,
            expires_at=_expires_at_from_payload(decoded),
        )
        db.session.commit()
        return None, "Session no longer exists. Please sign in again.", 401

    # Detect reuse of a revoked/already-rotated refresh token and invalidate the whole family
    is_blocklisted = (
        db.session.query(RevokedToken.id).filter_by(jti_hash=jti_hash).first() is not None
    )
    if (
        session.revoked_at is not None
        or is_blocklisted
        or not hmac.compare_digest(session.refresh_jti_hash or "", jti_hash)
        or (fam and fam != session.refresh_family_id)
    ):
        family_sessions = (
            db.session.query(UserSession)
            .filter(
                UserSession.user_id == user_id,
                UserSession.refresh_family_id == session.refresh_family_id,
                UserSession.revoked_at.is_(None),
            )
            .all()
        )
        for fam_sess in family_sessions:
            fam_sess.revoked_at = now
            fam_sess.revoked_reason = "refresh_token_reuse_detected"
        if session.revoked_at is None:
            session.revoked_at = now
            session.revoked_reason = "refresh_token_reuse_detected"
        _persist_revoked_jti(
            jti=jti,
            token_type="refresh",
            user_id=user_id,
            session_id=session.session_id,
            expires_at=_expires_at_from_payload(decoded),
        )
        db.session.commit()
        for fam_sess in family_sessions:
            invalidate_jwt_revocation_cache(sid=fam_sess.session_id)
        invalidate_jwt_revocation_cache(sid=session.session_id)
        return None, "Session revoked due to refresh token reuse detection.", 401

    expires_utc = _as_utc(session.expires_at)
    if expires_utc and expires_utc <= now:
        session.revoked_at = now
        session.revoked_reason = "expired"
        _persist_revoked_jti(
            jti=jti,
            token_type="refresh",
            user_id=user_id,
            session_id=session.session_id,
            expires_at=expires_utc,
        )
        db.session.commit()
        invalidate_jwt_revocation_cache(sid=session.session_id)
        return None, "Session expired. Please sign in again.", 401

    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        session.revoked_at = now
        session.revoked_reason = "user_inactive"
        _persist_revoked_jti(
            jti=jti,
            token_type="refresh",
            user_id=user_id,
            session_id=session.session_id,
            expires_at=expires_utc,
        )
        db.session.commit()
        return None, "Account is inactive", 403

    # Rotate: blocklist old refresh JTI and mint fresh pair on the same session/family
    _persist_revoked_jti(
        jti=jti,
        token_type="refresh",
        user_id=user.id,
        session_id=session.session_id,
        expires_at=_expires_at_from_payload(decoded),
    )

    new_access_token = create_access_token(
        identity=str(user.id),
        additional_claims={"sid": session.session_id},
    )
    new_refresh_token = create_refresh_token(
        identity=str(user.id),
        additional_claims={"sid": session.session_id, "fam": session.refresh_family_id},
    )
    new_refresh_jti = get_jti(new_refresh_token)
    refresh_delta = current_app.config.get("JWT_REFRESH_TOKEN_EXPIRES") or timedelta(days=14)

    session.refresh_jti_hash = hash_token_identifier(new_refresh_jti)
    session.last_used_at = now
    session.expires_at = now + refresh_delta
    if ip_address:
        session.ip_address = str(ip_address)[:64]

    db.session.commit()

    return {
        "user": user,
        "access_token": new_access_token,
        "refresh_token": new_refresh_token,
        "csrf_token": secrets.token_urlsafe(24),
        "session": serialize_user_session(session, current_session_id=session.session_id),
    }, None, 200


def revoke_session_by_id(user_id, target_session_id, current_jwt_payload=None, reason="user_revoked"):
    session = (
        db.session.query(UserSession)
        .filter_by(session_id=str(target_session_id), user_id=user_id)
        .first()
    )
    if not session:
        return None

    now = datetime.now(timezone.utc)
    if session.revoked_at is None:
        session.revoked_at = now
        session.revoked_reason = reason

    if (
        isinstance(current_jwt_payload, dict)
        and current_jwt_payload.get("sid") == session.session_id
    ):
        revoke_jwt_payload(current_jwt_payload)

    db.session.commit()
    invalidate_jwt_revocation_cache(sid=session.session_id)
    return session


def revoke_other_user_sessions(user_id, keep_session_id, reason="revoke_other_sessions"):
    now = datetime.now(timezone.utc)
    query = db.session.query(UserSession).filter(
        UserSession.user_id == user_id,
        UserSession.revoked_at.is_(None),
    )
    if keep_session_id:
        query = query.filter(UserSession.session_id != str(keep_session_id))

    sessions = query.all()
    for sess in sessions:
        sess.revoked_at = now
        sess.revoked_reason = reason

    db.session.commit()
    for sess in sessions:
        invalidate_jwt_revocation_cache(sid=sess.session_id)
    return len(sessions)


def revoke_all_user_sessions(user_id, current_jwt_payload=None, reason="logout_all"):
    now = datetime.now(timezone.utc)
    sessions = (
        db.session.query(UserSession)
        .filter(
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
        )
        .all()
    )
    for sess in sessions:
        sess.revoked_at = now
        sess.revoked_reason = reason

    if current_jwt_payload:
        revoke_jwt_payload(current_jwt_payload)

    db.session.commit()
    for sess in sessions:
        invalidate_jwt_revocation_cache(sid=sess.session_id)
    return len(sessions)


def list_active_user_sessions(user_id, current_session_id=None):
    now = datetime.now(timezone.utc)
    sessions = (
        db.session.query(UserSession)
        .filter(
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
        )
        .order_by(UserSession.last_used_at.desc(), UserSession.created_at.desc())
        .all()
    )
    results = []
    for sess in sessions:
        exp_utc = _as_utc(sess.expires_at)
        if exp_utc and exp_utc <= now:
            continue
        results.append(serialize_user_session(sess, current_session_id=current_session_id))
    return results


def serialize_user_session(session, current_session_id=None):
    created_utc = _as_utc(session.created_at)
    last_used_utc = _as_utc(session.last_used_at)
    expires_utc = _as_utc(session.expires_at)
    return {
        "session_id": session.session_id,
        "device_label": session.device_label or "VAYNORA Client",
        "ip_address": session.ip_address or "",
        "is_current": bool(current_session_id and session.session_id == current_session_id),
        "created_at": created_utc.isoformat() if created_utc else None,
        "last_used_at": last_used_utc.isoformat() if last_used_utc else None,
        "expires_at": expires_utc.isoformat() if expires_utc else None,
        "is_revoked": session.revoked_at is not None,
    }
