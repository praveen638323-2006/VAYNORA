from datetime import datetime, timedelta, timezone
import re
import secrets

from flask import jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash

from extensions import db
from models import ArchiveEvent, ArchiveVaultSecurity, ArchiveVaultSession
from services.auth_security_service import hash_token_identifier

VALID_PIN_LENGTHS = (4, 6)
MAX_FREE_ATTEMPTS = 5
MIN_AUTO_LOCK_MINUTES = 1
MAX_AUTO_LOCK_MINUTES = 30


def _as_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def validate_pin_value(pin, pin_length=None):
    if not isinstance(pin, str):
        return False, "PIN must be a numeric string."
    cleaned = pin.strip()
    if not re.fullmatch(r"\d+", cleaned):
        return False, "PIN must contain digits only."
    if len(cleaned) not in VALID_PIN_LENGTHS:
        return False, "PIN must be either 4 or 6 digits."
    if pin_length is not None and len(cleaned) != int(pin_length):
        return False, f"PIN must be exactly {int(pin_length)} digits."
    return True, ""


def hash_vault_pin(pin):
    """Hash a numeric PIN using memory-hard scrypt with unique CSPRNG salt."""
    return generate_password_hash(str(pin).strip(), method="scrypt:32768:8:1")


def verify_vault_pin(pin, stored_hash):
    if not pin or not stored_hash:
        return False
    return check_password_hash(stored_hash, str(pin).strip())


def compute_lockout_seconds(failed_attempts):
    if failed_attempts >= 11:
        return 900  # 15 minutes
    if failed_attempts >= 8:
        return 300  # 5 minutes
    if failed_attempts >= MAX_FREE_ATTEMPTS:
        return 60   # 1 minute
    return 0


def revoke_all_vault_sessions(user_id):
    ArchiveVaultSession.query.filter_by(user_id=user_id, revoked=False).update(
        {"revoked": True}
    )


def issue_vault_session(user_id, auto_lock_minutes=5):
    """Create a short-lived opaque Vault session token (stored SHA-256 hashed)."""
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    minutes = max(MIN_AUTO_LOCK_MINUTES, min(MAX_AUTO_LOCK_MINUTES, int(auto_lock_minutes or 5)))
    expires_at = now + timedelta(minutes=minutes)

    session = ArchiveVaultSession(
        user_id=user_id,
        token_hash=hash_token_identifier(raw_token),
        expires_at=expires_at,
        last_activity_at=now,
        revoked=False,
    )
    db.session.add(session)
    return raw_token, session


def _log_security_event(user_id, action, details):
    """Audit log without ever recording PINs, hashes, or raw tokens."""
    db.session.add(
        ArchiveEvent(
            user_id=user_id,
            conversation_id=None,
            actor_id=user_id,
            action=action,
            details=(details or "")[:255] or None,
        )
    )


def get_vault_security(user_id):
    return ArchiveVaultSecurity.query.filter_by(user_id=user_id).first()


def validate_active_vault_session(user_id, raw_token):
    """
    Validate an opaque X-Vault-Token for user_id.
    Returns (session_obj | None, error_code | None).
    """
    if not raw_token or not isinstance(raw_token, str):
        return None, "missing_token"

    token_hash = hash_token_identifier(raw_token.strip())
    session = ArchiveVaultSession.query.filter_by(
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

    sec = get_vault_security(user_id)
    minutes = max(MIN_AUTO_LOCK_MINUTES, min(MAX_AUTO_LOCK_MINUTES, int(sec.auto_lock_minutes if sec else 5)))
    session.last_activity_at = now
    session.expires_at = now + timedelta(minutes=minutes)
    db.session.commit()
    return session, None


def require_unlocked_vault(user_id):
    """
    Require that user_id has configured a Vault PIN AND holds a valid active
    X-Vault-Token session. Returns None when authorized, else (response, status).
    """
    sec = get_vault_security(user_id)
    if not sec:
        return (
            jsonify({
                "success": False,
                "vault_locked": True,
                "setup_required": True,
                "message": "Set up a Secure Vault PIN to access archived conversations.",
            }),
            423,
        )

    raw_token = request.headers.get("X-Vault-Token", "")
    session, err = validate_active_vault_session(user_id, raw_token)
    if not session:
        return (
            jsonify({
                "success": False,
                "vault_locked": True,
                "setup_required": False,
                "reason": err,
                "message": "Archive Vault is locked. Enter your PIN to unlock.",
            }),
            423,
        )
    return None
