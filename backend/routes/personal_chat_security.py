from datetime import datetime, timedelta, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from werkzeug.security import check_password_hash

from extensions import db
from models import PersonalChatSecurity, PersonalChatSession, User
from services.auth_security_service import check_rate_limit, get_client_ip, hash_token_identifier
from services.personal_chat_security_service import (
    MAX_AUTO_LOCK_MINUTES,
    MIN_AUTO_LOCK_MINUTES,
    _as_utc,
    compute_lockout_seconds,
    get_personal_chat_security,
    hash_personal_chat_password,
    issue_personal_chat_session,
    revoke_all_personal_chat_sessions,
    validate_active_personal_chat_session,
    validate_personal_chat_password,
    verify_personal_chat_password,
)

personal_chat_security_bp = Blueprint(
    "personal_chat_security",
    __name__,
    url_prefix="/api/personal-chat/security",
)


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


@personal_chat_security_bp.route("/status", methods=["GET"])
@jwt_required()
def get_status():
    user, err = _get_active_user()
    if err:
        return err

    sec = get_personal_chat_security(user.id)
    if not sec:
        return jsonify({
            "success": True,
            "is_configured": False,
            "is_unlocked": True,
            "auto_lock_minutes": 15,
            "remaining_lockout_seconds": 0,
        }), 200

    raw_token = request.headers.get("X-Personal-Chat-Token", "")
    session, _serr = validate_active_personal_chat_session(user.id, raw_token) if raw_token else (None, "missing")
    return jsonify({
        "success": True,
        **sec.to_public_dict(),
        "is_unlocked": session is not None,
        "remaining_lockout_seconds": _remaining_lockout_seconds(sec),
    }), 200


@personal_chat_security_bp.route("/setup", methods=["POST"])
@jwt_required()
def setup_password():
    user, err = _get_active_user()
    if err:
        return err

    if get_personal_chat_security(user.id):
        return jsonify({
            "success": False,
            "message": "Personal Chat password is already configured. Use change-password or reset-password.",
        }), 409

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    password = data.get("password")
    confirm_password = data.get("confirm_password")
    ok, msg = validate_personal_chat_password(password)
    if not ok:
        return jsonify({"success": False, "message": msg}), 400
    if password != confirm_password:
        return jsonify({"success": False, "message": "Password confirmation does not match."}), 400

    auto_lock = data.get("auto_lock_minutes", 15)
    try:
        auto_lock = max(MIN_AUTO_LOCK_MINUTES, min(MAX_AUTO_LOCK_MINUTES, int(auto_lock)))
    except (ValueError, TypeError):
        auto_lock = 15

    sec = PersonalChatSecurity(
        user_id=user.id,
        password_hash=hash_personal_chat_password(password),
        auto_lock_minutes=auto_lock,
        failed_attempts=0,
    )
    db.session.add(sec)
    raw_token, session = issue_personal_chat_session(user.id, auto_lock_minutes=auto_lock)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Personal Chat password protection enabled.",
        "personal_chat_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "security": sec.to_public_dict(),
    }), 201


@personal_chat_security_bp.route("/unlock", methods=["POST"])
@jwt_required()
def unlock_personal_chats():
    user, err = _get_active_user()
    if err:
        return err

    allowed, retry_after = check_rate_limit("personal_chat_unlock", f"{user.id}:{get_client_ip(request)}", 12, 60)
    if not allowed:
        return jsonify({
            "success": False,
            "message": "Too many unlock attempts. Please wait before trying again.",
            "retry_after_seconds": retry_after,
        }), 429

    sec = get_personal_chat_security(user.id)
    if not sec:
        return jsonify({
            "success": False,
            "setup_required": True,
            "message": "Personal Chat password is not configured.",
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

    password = data.get("password")
    if not isinstance(password, str) or not password:
        return jsonify({"success": False, "message": "Password is required."}), 400

    if not verify_personal_chat_password(password, sec.password_hash):
        sec.failed_attempts = int(sec.failed_attempts or 0) + 1
        lock_secs = compute_lockout_seconds(sec.failed_attempts)
        if lock_secs > 0:
            sec.lockout_until = datetime.now(timezone.utc) + timedelta(seconds=lock_secs)
        db.session.commit()
        if lock_secs > 0:
            return jsonify({
                "success": False,
                "message": f"Incorrect password. Personal Chats locked for {lock_secs} seconds.",
                "retry_after_seconds": lock_secs,
            }), 429
        return jsonify({
            "success": False,
            "message": "Incorrect password. Please try again.",
        }), 401

    sec.failed_attempts = 0
    sec.lockout_until = None
    raw_token, session = issue_personal_chat_session(user.id, auto_lock_minutes=sec.auto_lock_minutes)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Personal Chats unlocked.",
        "personal_chat_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "auto_lock_minutes": sec.auto_lock_minutes,
    }), 200


@personal_chat_security_bp.route("/lock", methods=["POST"])
@jwt_required()
def lock_personal_chats():
    user, err = _get_active_user()
    if err:
        return err

    raw_token = request.headers.get("X-Personal-Chat-Token", "")
    if raw_token:
        token_hash = hash_token_identifier(raw_token.strip())
        PersonalChatSession.query.filter_by(user_id=user.id, token_hash=token_hash).update(
            {"revoked": True}
        )
    else:
        revoke_all_personal_chat_sessions(user.id)

    db.session.commit()
    return jsonify({"success": True, "message": "Personal Chats locked."}), 200


@personal_chat_security_bp.route("/change-password", methods=["POST"])
@jwt_required()
def change_password():
    user, err = _get_active_user()
    if err:
        return err

    sec = get_personal_chat_security(user.id)
    if not sec:
        return jsonify({"success": False, "message": "Personal Chat password is not configured."}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    current_password = data.get("current_password")
    if not isinstance(current_password, str) or not verify_personal_chat_password(current_password, sec.password_hash):
        return jsonify({"success": False, "message": "Current Personal Chat password is incorrect."}), 401

    new_password = data.get("new_password")
    confirm_password = data.get("confirm_password")
    ok, msg = validate_personal_chat_password(new_password)
    if not ok:
        return jsonify({"success": False, "message": msg}), 400
    if new_password != confirm_password:
        return jsonify({"success": False, "message": "Password confirmation does not match."}), 400

    sec.password_hash = hash_personal_chat_password(new_password)
    sec.failed_attempts = 0
    sec.lockout_until = None
    revoke_all_personal_chat_sessions(user.id)
    raw_token, session = issue_personal_chat_session(user.id, auto_lock_minutes=sec.auto_lock_minutes)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Personal Chat password updated successfully.",
        "personal_chat_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "security": sec.to_public_dict(),
    }), 200


@personal_chat_security_bp.route("/disable", methods=["POST"])
@jwt_required()
def disable_password():
    user, err = _get_active_user()
    if err:
        return err

    sec = get_personal_chat_security(user.id)
    if not sec:
        return jsonify({"success": False, "message": "Personal Chat password is not configured."}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    current_password = data.get("current_password")
    if not isinstance(current_password, str) or not verify_personal_chat_password(current_password, sec.password_hash):
        return jsonify({"success": False, "message": "Current Personal Chat password is incorrect."}), 401

    revoke_all_personal_chat_sessions(user.id)
    db.session.delete(sec)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Personal Chat password protection disabled.",
    }), 200


@personal_chat_security_bp.route("/reset-password", methods=["POST"])
@jwt_required()
def reset_password():
    """Secure forgotten password recovery requiring verified VAYNORA account password."""
    user, err = _get_active_user()
    if err:
        return err

    allowed, retry_after = check_rate_limit("personal_chat_reset", f"{user.id}:{get_client_ip(request)}", 5, 300)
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
        return jsonify({"success": False, "message": "Your VAYNORA account password is required."}), 400

    if not user.password_hash or not check_password_hash(user.password_hash, account_password):
        return jsonify({"success": False, "message": "Account password is incorrect."}), 401

    new_password = data.get("new_password")
    confirm_password = data.get("confirm_password")
    ok, msg = validate_personal_chat_password(new_password)
    if not ok:
        return jsonify({"success": False, "message": msg}), 400
    if new_password != confirm_password:
        return jsonify({"success": False, "message": "Password confirmation does not match."}), 400

    sec = get_personal_chat_security(user.id)
    if not sec:
        sec = PersonalChatSecurity(
            user_id=user.id,
            password_hash=hash_personal_chat_password(new_password),
            auto_lock_minutes=15,
            failed_attempts=0,
        )
        db.session.add(sec)
    else:
        sec.password_hash = hash_personal_chat_password(new_password)
        sec.failed_attempts = 0
        sec.lockout_until = None

    revoke_all_personal_chat_sessions(user.id)
    raw_token, session = issue_personal_chat_session(user.id, auto_lock_minutes=sec.auto_lock_minutes)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Personal Chat password reset successfully.",
        "personal_chat_token": raw_token,
        "expires_at": session.expires_at.isoformat(),
        "security": sec.to_public_dict(),
    }), 200
