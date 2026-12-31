from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from extensions import db, socketio
from models import BlockedUser, User
from services.block_service import get_block_status

blocks_bp = Blueprint("blocks", __name__, url_prefix="/api/blocks")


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


def _emit_block_sync(blocker_id, blocked_id, action):
    """Best-effort real-time sync across all active sessions of both users."""
    for target_id, peer_id, is_blocker in (
        (blocker_id, blocked_id, True),
        (blocked_id, blocker_id, False),
    ):
        try:
            socketio.emit(
                "block_status_changed",
                {
                    "action": action,
                    "peer_user_id": peer_id,
                    "blocked_by_me": action == "blocked" if is_blocker else False,
                    "blocked_me": action == "blocked" if not is_blocker else False,
                },
                room=f"user:{int(target_id)}",
            )
        except Exception:
            pass


@blocks_bp.route("/", methods=["GET"])
@jwt_required()
def list_blocked_users():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    search_q = (request.args.get("q") or "").strip().lower()
    rows = (
        BlockedUser.query.filter_by(blocker_id=user.id)
        .order_by(BlockedUser.created_at.desc(), BlockedUser.id.desc())
        .all()
    )
    items = [r.to_dict() for r in rows]
    if search_q:
        items = [
            item
            for item in items
            if search_q
            in f"{(item.get('blocked_user') or {}).get('full_name') or ''} {(item.get('blocked_user') or {}).get('email') or ''}".lower()
        ]

    return jsonify({
        "success": True,
        "total": len(items),
        "blocked_users": items,
    }), 200


@blocks_bp.route("/", methods=["POST"])
@jwt_required()
def block_user():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    raw_target = data.get("user_id")
    try:
        target_id = int(raw_target)
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "Valid user_id is required"}), 400

    if target_id == user.id:
        return jsonify({"success": False, "message": "You cannot block yourself"}), 400

    target = db.session.get(User, target_id)
    if not target or not target.is_active:
        return jsonify({"success": False, "message": "User not found or inactive"}), 404

    existing = BlockedUser.query.filter_by(
        blocker_id=user.id,
        blocked_id=target_id,
    ).first()
    if existing:
        return jsonify({
            "success": True,
            "message": "Contact is already blocked",
            "block": existing.to_dict(),
            "status": get_block_status(user.id, target_id),
        }), 200

    entry = BlockedUser(blocker_id=user.id, blocked_id=target_id)
    db.session.add(entry)
    db.session.commit()

    _emit_block_sync(user.id, target_id, "blocked")

    return jsonify({
        "success": True,
        "message": "Contact blocked successfully",
        "block": entry.to_dict(),
        "status": get_block_status(user.id, target_id),
    }), 201


@blocks_bp.route("/<int:blocked_user_id>", methods=["DELETE"])
@jwt_required()
def unblock_user(blocked_user_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    entry = BlockedUser.query.filter_by(
        blocker_id=user.id,
        blocked_id=blocked_user_id,
    ).first()
    if not entry:
        return jsonify({
            "success": False,
            "message": "Block entry not found or you are not authorized to unblock",
        }), 404

    db.session.delete(entry)
    db.session.commit()

    _emit_block_sync(user.id, blocked_user_id, "unblocked")

    return jsonify({
        "success": True,
        "message": "Contact unblocked successfully",
        "status": get_block_status(user.id, blocked_user_id),
    }), 200


@blocks_bp.route("/status/<int:other_user_id>", methods=["GET"])
@jwt_required()
def block_status_for_user(other_user_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    return jsonify({
        "success": True,
        "other_user_id": other_user_id,
        **get_block_status(user.id, other_user_id),
    }), 200
