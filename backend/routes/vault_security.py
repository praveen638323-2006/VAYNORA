from datetime import datetime, timedelta, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from werkzeug.security import check_password_hash

from extensions import db
from models import ArchiveVaultSession, User
from models.archive_vault_security import ArchiveVaultSecurity
from services.auth_security_service import check_rate_limit, get_client_ip, hash_token_identifier
from services.vault_security_service import (
    MAX_AUTO_LOCK_MINUTES,
    MIN_AUTO_LOCK_MINUTES,
    VALID_PIN_LENGTHS,
    _as_utc,
    _log_security_event,
    compute_lockout_seconds,
    get_vault_security,
    hash_vault_pin,
    issue_vault_session,
    require_unlocked_vault,
    revoke_all_vault_sessions,
    validate_active_vault_session,
    validate_pin_value,
    verify_vault_pin,
)

vault_security_bp = Blueprint("vault_security", __name__, url_prefix="/api/archive/security")


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (
            jsonify({"success": False, "message": "Invalid authentication token"}),
            401,
        )
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (
            jsonify({"success": False, "message": "User account is unavailable or inactive"}),
            403,
        )
    return user, None


def _remaining_lockout_seconds(sec):
    if not sec or not sec.lockout_until:
        return 0
    now = datetime.now(timezone.utc)
    delta = (_as_utc(sec.lockout_until) - now).total_seconds()
    return max(0, int(delta))


@vault_security_bp.route("/status", methods=["GET"])
@jwt_required()
def get_security_status():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    sec = get_vault_security(user.id)
    if not sec:
        return jsonify({
            "success": True,
            "is_configured": False,
            "is_unlocked": False,
            "pin_length": None,
            "auto_lock_minutes": 5,
            "remaining_lockout_seconds": 0,
        }), 200

    raw_token = request.headers.get("X-Vault-Token", "")
    session, _err = validate_active_vault_session(user.id, raw_token) if raw_token else (None, "missing")
    return jsonify({
        "success": True,
        **sec.to_public_dict(),
        "is_unlocked": session is not None,
        "remaining_lockout_seconds": _remaining_lockout_seconds(sec),
    }), 200


@vault_security_bp.route("/setup", methods=["POST"])
@jwt_required()
def setup_vault_pin():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    if get_vault_security(user.id):
        return jsonify({
            "success": False,
            "message": "Vault PIN is already configured. Use change-pin or reset-pin.",
        }), 409

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    pin_length = data.get("pin_length", 4)
    try:
        pin_length = int(pin_length)
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "pin_length must be 4 or 6"}), 400
    if pin_length not in VALID_PIN_LENGTHS:
        return jsonify({"success": False, "message": "Choose either a 4-digit or 6-digit PIN."}), 400

    pin = str(data.get("pin") or "").strip()
    confirm_pin = str(data.get("confirm_pin") or "").strip()
    ok, err = validate_pin_value(pin, pin_length)
    if not ok:
        return jsonify({"success": False, "message": err}), 400
    if pin != confirm_pin:
        return jsonify({"success": False, "message": "PIN confirmation does not match."}), 400

    auto_lock = data.get("auto_lock_minutes", 5)
    try:
        auto_lock = max(MIN_AUTO_LOCK_MINUTES, min(MAX_AUTO_LOCK_MINUTES, int(auto_lock)))
    except (ValueError, TypeError):
        auto_lock = 5

    sec = ArchiveVaultSecurity(
        user_id=user.id,
        pin_hash=hash_vault_pin(pin),
        pin_length=pin_length,
        auto_lock_minutes=auto_lock,
        failed_attempts=0,
    )
    db.session.add(sec)
    raw_token, session = issue_vault_session(user.id, auto_lock_minutes=auto_lock)
    _log_security_event(user.id, "vault_pin_created", f"Configured {pin_length}-digit Secure Vault PIN")
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Secure Vault PIN created successfully.",
        "vault_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "security": sec.to_public_dict(),
    }), 201


@vault_security_bp.route("/unlock", methods=["POST"])
@jwt_required()
def unlock_vault():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    allowed, retry_after = check_rate_limit("vault_unlock", f"{user.id}:{get_client_ip(request)}", 12, 60)
    if not allowed:
        return jsonify({
            "success": False,
            "message": "Too many unlock attempts. Please wait before trying again.",
            "retry_after_seconds": retry_after,
        }), 429

    sec = get_vault_security(user.id)
    if not sec:
        return jsonify({
            "success": False,
            "setup_required": True,
            "message": "Vault PIN has not been set up yet.",
        }), 400

    remaining = _remaining_lockout_seconds(sec)
    if remaining > 0:
        return jsonify({
            "success": False,
            "message": f"Too many incorrect attempts. Try again in {remaining}s.",
            "retry_after_seconds": remaining,
        }), 429

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    pin = str(data.get("pin") or "").strip()
    ok, err = validate_pin_value(pin, sec.pin_length)
    if not ok:
        return jsonify({"success": False, "message": err}), 400

    if not verify_vault_pin(pin, sec.pin_hash):
        sec.failed_attempts = int(sec.failed_attempts or 0) + 1
        lock_secs = compute_lockout_seconds(sec.failed_attempts)
        if lock_secs > 0:
            sec.lockout_until = datetime.now(timezone.utc) + timedelta(seconds=lock_secs)
        _log_security_event(
            user.id,
            "vault_unlock_failed",
            f"Failed Vault unlock attempt ({sec.failed_attempts})",
        )
        db.session.commit()
        if lock_secs > 0:
            return jsonify({
                "success": False,
                "message": f"Incorrect PIN. Vault locked for {lock_secs} seconds.",
                "retry_after_seconds": lock_secs,
            }), 429
        return jsonify({
            "success": False,
            "message": "Incorrect PIN. Please try again.",
        }), 401

    sec.failed_attempts = 0
    sec.lockout_until = None
    raw_token, session = issue_vault_session(user.id, auto_lock_minutes=sec.auto_lock_minutes)
    _log_security_event(user.id, "vault_unlocked", "Archive Vault unlocked")
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Archive Vault unlocked.",
        "vault_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "auto_lock_minutes": sec.auto_lock_minutes,
    }), 200


@vault_security_bp.route("/lock", methods=["POST"])
@jwt_required()
def lock_vault():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    raw_token = request.headers.get("X-Vault-Token", "")
    if raw_token:
        token_hash = hash_token_identifier(raw_token.strip())
        ArchiveVaultSession.query.filter_by(user_id=user.id, token_hash=token_hash).update(
            {"revoked": True}
        )
    else:
        revoke_all_vault_sessions(user.id)

    _log_security_event(user.id, "vault_locked", "Archive Vault locked manually")
    db.session.commit()
    return jsonify({"success": True, "message": "Archive Vault locked."}), 200


@vault_security_bp.route("/settings", methods=["PATCH", "PUT"])
@jwt_required()
def update_security_settings():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    sec = get_vault_security(user.id)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    if "auto_lock_minutes" in data:
        try:
            minutes = int(data["auto_lock_minutes"])
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "auto_lock_minutes must be an integer"}), 400
        if minutes < MIN_AUTO_LOCK_MINUTES or minutes > MAX_AUTO_LOCK_MINUTES:
            return jsonify({
                "success": False,
                "message": f"Auto-lock timeout must be between {MIN_AUTO_LOCK_MINUTES} and {MAX_AUTO_LOCK_MINUTES} minutes.",
            }), 400
        sec.auto_lock_minutes = minutes

    _log_security_event(user.id, "vault_settings_updated", f"Auto-lock set to {sec.auto_lock_minutes} min")
    db.session.commit()
    return jsonify({
        "success": True,
        "message": "Vault security settings updated.",
        "security": sec.to_public_dict(),
    }), 200


@vault_security_bp.route("/change-pin", methods=["POST"])
@jwt_required()
def change_vault_pin():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    sec = get_vault_security(user.id)
    if not sec:
        return jsonify({"success": False, "message": "Vault PIN is not configured yet."}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    current_pin = str(data.get("current_pin") or "").strip()
    if not verify_vault_pin(current_pin, sec.pin_hash):
        return jsonify({"success": False, "message": "Current PIN is incorrect."}), 401

    pin_length = data.get("pin_length", sec.pin_length)
    try:
        pin_length = int(pin_length)
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "pin_length must be 4 or 6"}), 400

    new_pin = str(data.get("new_pin") or "").strip()
    confirm_pin = str(data.get("confirm_pin") or "").strip()
    ok, err = validate_pin_value(new_pin, pin_length)
    if not ok:
        return jsonify({"success": False, "message": err}), 400
    if new_pin != confirm_pin:
        return jsonify({"success": False, "message": "PIN confirmation does not match."}), 400

    sec.pin_hash = hash_vault_pin(new_pin)
    sec.pin_length = pin_length
    sec.failed_attempts = 0
    sec.lockout_until = None
    revoke_all_vault_sessions(user.id)
    raw_token, session = issue_vault_session(user.id, auto_lock_minutes=sec.auto_lock_minutes)
    _log_security_event(user.id, "vault_pin_changed", f"Updated Vault PIN ({pin_length}-digit)")
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Vault PIN updated successfully.",
        "vault_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "security": sec.to_public_dict(),
    }), 200


@vault_security_bp.route("/reset-pin", methods=["POST"])
@jwt_required()
def reset_vault_pin():
    """Secure Forgot PIN reset requiring verified VAYNORA account password."""
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    allowed, retry_after = check_rate_limit("vault_reset", f"{user.id}:{get_client_ip(request)}", 5, 300)
    if not allowed:
        return jsonify({
            "success": False,
            "message": "Too many reset attempts. Please wait before trying again.",
            "retry_after_seconds": retry_after,
        }), 429

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    account_password = data.get("account_password")
    if not isinstance(account_password, str) or not account_password:
        return jsonify({"success": False, "message": "Account password is required to reset Vault PIN."}), 400

    if not user.password_hash or not check_password_hash(user.password_hash, account_password):
        _log_security_event(user.id, "vault_pin_reset_failed", "Incorrect account password during Vault PIN reset")
        db.session.commit()
        return jsonify({"success": False, "message": "Account password is incorrect."}), 401

    pin_length = data.get("pin_length", 4)
    try:
        pin_length = int(pin_length)
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "pin_length must be 4 or 6"}), 400
    if pin_length not in VALID_PIN_LENGTHS:
        return jsonify({"success": False, "message": "Choose either a 4-digit or 6-digit PIN."}), 400

    new_pin = str(data.get("new_pin") or "").strip()
    confirm_pin = str(data.get("confirm_pin") or "").strip()
    ok, err = validate_pin_value(new_pin, pin_length)
    if not ok:
        return jsonify({"success": False, "message": err}), 400
    if new_pin != confirm_pin:
        return jsonify({"success": False, "message": "PIN confirmation does not match."}), 400

    sec = get_vault_security(user.id)
    if not sec:
        sec = ArchiveVaultSecurity(
            user_id=user.id,
            pin_hash=hash_vault_pin(new_pin),
            pin_length=pin_length,
            auto_lock_minutes=5,
            failed_attempts=0,
        )
        db.session.add(sec)
    else:
        sec.pin_hash = hash_vault_pin(new_pin)
        sec.pin_length = pin_length
        sec.failed_attempts = 0
        sec.lockout_until = None

    revoke_all_vault_sessions(user.id)
    raw_token, session = issue_vault_session(user.id, auto_lock_minutes=sec.auto_lock_minutes)
    _log_security_event(user.id, "vault_pin_reset", f"Reset Vault PIN after account password verification ({pin_length}-digit)")
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Vault PIN reset successfully. Previous Vault sessions were invalidated.",
        "vault_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "security": sec.to_public_dict(),
    }), 200
