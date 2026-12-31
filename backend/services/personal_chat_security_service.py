from datetime import datetime, timedelta, timezone
import secrets

from flask import request
from werkzeug.security import check_password_hash, generate_password_hash

from extensions import db
from models import PersonalChatSecurity, PersonalChatSession
from services.auth_security_service import hash_token_identifier

MIN_PASSWORD_LENGTH = 6
MAX_PASSWORD_LENGTH = 128
MAX_FREE_ATTEMPTS = 5
MIN_AUTO_LOCK_MINUTES = 1
MAX_AUTO_LOCK_MINUTES = 60


def _as_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def validate_personal_chat_password(password):
    if not isinstance(password, str):
        return False, "Password must be text."
    if len(password) < MIN_PASSWORD_LENGTH:
        return False, f"Password must be at least {MIN_PASSWORD_LENGTH} characters."
    if len(password) > MAX_PASSWORD_LENGTH:
        return False, f"Password cannot exceed {MAX_PASSWORD_LENGTH} characters."
    return True, ""


def hash_personal_chat_password(password):
    """Hash Personal Chat password using memory-hard scrypt with unique CSPRNG salt."""
    return generate_password_hash(password, method="scrypt:32768:8:1")


def verify_personal_chat_password(password, stored_hash):
    if not password or not stored_hash:
        return False
    return check_password_hash(stored_hash, password)


def compute_lockout_seconds(failed_attempts):
    if failed_attempts >= 11:
        return 900  # 15 minutes
    if failed_attempts >= 8:
        return 300  # 5 minutes
    if failed_attempts >= MAX_FREE_ATTEMPTS:
        return 60   # 1 minute
    return 0


def get_personal_chat_security(user_id):
    return PersonalChatSecurity.query.filter_by(user_id=user_id).first()


def revoke_all_personal_chat_sessions(user_id):
    PersonalChatSession.query.filter_by(user_id=user_id, revoked=False).update(
        {"revoked": True}
    )


def issue_personal_chat_session(user_id, auto_lock_minutes=15):
    """Create a short-lived opaque Personal Chat unlock token (stored SHA-256 hashed)."""
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    minutes = max(MIN_AUTO_LOCK_MINUTES, min(MAX_AUTO_LOCK_MINUTES, int(auto_lock_minutes or 15)))
    expires_at = now + timedelta(minutes=minutes)

    session = PersonalChatSession(
        user_id=user_id,
        token_hash=hash_token_identifier(raw_token),
        expires_at=expires_at,
        last_activity_at=now,
        revoked=False,
    )
    db.session.add(session)
    return raw_token, session


def validate_active_personal_chat_session(user_id, raw_token):
    """
    Validate an opaque X-Personal-Chat-Token for user_id.
    Returns (session_obj | None, error_code | None).
    """
    if not raw_token or not isinstance(raw_token, str):
        return None, "missing_token"

    token_hash = hash_token_identifier(raw_token.strip())
    session = PersonalChatSession.query.filter_by(
        user_id=user_id,
        token_hash=token_hash,
        revoked=False,
    ).first()
    if not session:
        return None, "invalid_token"

    now = datetime.now(timezone.utc)
    if _as_utc(session.expires_at) <= now:
        session.revoked = True
        db.session.commit()
        return None, "expired_token"

    session.last_activity_at = now
    return session, None


def is_personal_chat_locked(user_id):
    """
    Return True iff the user has enabled Personal Chat password protection
    AND the current HTTP request does not carry a valid X-Personal-Chat-Token.
    """
    sec = get_personal_chat_security(user_id)
    if not sec:
        return False
    raw_token = request.headers.get("X-Personal-Chat-Token", "")
    session, _err = validate_active_personal_chat_session(user_id, raw_token) if raw_token else (None, "missing")
    return session is None
