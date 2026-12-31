"""Unified Lock Vault API (Global Lock + Individual Chat Lock across Personal, Group & Archived chats)."""
from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy.orm import selectinload

from extensions import db
from models import Conversation, ConversationMember, User
from services.personal_chat_security_service import (
    _as_utc,
    get_personal_chat_security,
    is_personal_chat_locked,
    revoke_all_personal_chat_sessions,
)

lock_vault_bp = Blueprint("lock_vault", __name__, url_prefix="/api/lock-vault")


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({"success": False, "message": "Invalid authentication token."}), 401)
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({"success": False, "message": "User account unavailable or inactive."}), 403)
    return user, None


def _remaining_lockout_seconds(sec):
    if not sec or not sec.lockout_until:
        return 0
    now = datetime.now(timezone.utc)
    return max(0, int((_as_utc(sec.lockout_until) - now).total_seconds()))


def _serialize_vault_conversation(conv, membership, current_user_id, global_lock_enabled):
    name = conv.name
    avatar = getattr(conv, "avatar_url", None)
    if conv.conversation_type == "personal":
        for m in conv.members:
            if m.user_id != current_user_id and m.user:
                name = m.user.full_name
                avatar = m.user.profile_picture
                break
    is_ind_locked = bool(membership.is_locked)
    return {
        "conversation_id": conv.id,
        "conversation_type": conv.conversation_type,
        "name": name or ("Group" if conv.conversation_type == "group" else "Personal Chat"),
        "avatar_url": avatar,
        "member_count": len(conv.members),
        "is_archived": bool(membership.is_archived),
        "archived_at": membership.archived_at.isoformat() if membership.archived_at else None,
        "is_locked": is_ind_locked,
        "is_protected": bool(is_ind_locked or global_lock_enabled),
        "protected_by": (
            "global+individual" if (global_lock_enabled and is_ind_locked)
            else "global" if global_lock_enabled
            else "individual" if is_ind_locked
            else "none"
        ),
        "locked_at": membership.locked_at.isoformat() if membership.locked_at else None,
        "last_message_at": conv.last_message_at.isoformat() if conv.last_message_at else conv.created_at.isoformat(),
    }


@lock_vault_bp.route("/overview", methods=["GET"])
@jwt_required()
def get_lock_vault_overview():
    user, err = _get_active_user()
    if err:
        return err

    sec = get_personal_chat_security(user.id)
    is_configured = sec is not None
    global_lock_enabled = bool(sec.global_lock_enabled) if sec else False
    is_locked = is_personal_chat_locked(user.id)

    memberships = (
        ConversationMember.query.filter_by(user_id=user.id)
        .join(Conversation, Conversation.id == ConversationMember.conversation_id)
        .filter(Conversation.workspace_id.is_(None))
        .all()
    )
    individually_locked_count = sum(1 for m in memberships if m.is_locked)
    archived_count = sum(1 for m in memberships if m.is_archived)

    base = {
        "success": True,
        "is_configured": is_configured,
        "is_unlocked": not is_locked,
        "global_lock_enabled": global_lock_enabled,
        "individually_locked_count": individually_locked_count,
        "archived_count": archived_count,
        "total_conversations": len(memberships),
        "remaining_lockout_seconds": _remaining_lockout_seconds(sec),
    }

    # NEVER expose protected conversation names, previews, or metadata while locked!
    if is_locked:
        return jsonify({
            **base,
            "personal_chats": [],
            "group_chats": [],
            "archived_chats": [],
            "individually_locked_chats": [],
        }), 200

    convs = (
        db.session.query(Conversation)
        .join(ConversationMember, Conversation.id == ConversationMember.conversation_id)
        .options(selectinload(Conversation.members).selectinload(ConversationMember.user))
        .filter(
            ConversationMember.user_id == user.id,
            Conversation.workspace_id.is_(None),
        )
        .all()
    )
    m_by_conv = {m.conversation_id: m for m in memberships}
    q = (request.args.get("q") or "").strip().lower()

    all_items = []
    for c in convs:
        m = m_by_conv.get(c.id)
        if not m:
            continue
        item = _serialize_vault_conversation(c, m, user.id, global_lock_enabled)
        if q and q not in (item["name"] or "").lower():
            continue
        all_items.append(item)

    all_items.sort(key=lambda x: x["last_message_at"] or "", reverse=True)
    return jsonify({
        **base,
        "personal_chats": [i for i in all_items if i["conversation_type"] == "personal"],
        "group_chats": [i for i in all_items if i["conversation_type"] == "group"],
        "archived_chats": [i for i in all_items if i["is_archived"]],
        "individually_locked_chats": [i for i in all_items if i["is_locked"]],
    }), 200


@lock_vault_bp.route("/global-lock", methods=["POST"])
@jwt_required()
def toggle_global_lock():
    user, err = _get_active_user()
    if err:
        return err

    sec = get_personal_chat_security(user.id)
    if not sec:
        return jsonify({
            "success": False,
            "setup_required": True,
            "message": "Set a Lock Vault password first before enabling Global Lock.",
        }), 400

    if is_personal_chat_locked(user.id):
        return jsonify({
            "success": False,
            "locked": True,
            "message": "Unlock Lock Vault before changing Global Lock settings.",
        }), 423

    data = request.get_json(silent=True) or {}
    enabled = bool(data.get("enabled"))
    sec.global_lock_enabled = enabled
    # Priority rule: Disabling Global Lock NEVER removes individual conversation locks!
    db.session.commit()

    return jsonify({
        "success": True,
        "global_lock_enabled": bool(sec.global_lock_enabled),
        "message": (
            "Global Lock enabled. All eligible Personal, Group & Archived chats are now protected."
            if enabled
            else "Global Lock disabled. Individually locked chats remain protected."
        ),
    }), 200


@lock_vault_bp.route("/lock-all-now", methods=["POST"])
@jwt_required()
def lock_all_now():
    user, err = _get_active_user()
    if err:
        return err
    revoke_all_personal_chat_sessions(user.id)
    db.session.commit()
    return jsonify({"success": True, "message": "Lock Vault locked immediately."}), 200


@lock_vault_bp.route("/conversations/<int:conversation_id>/lock", methods=["POST"])
@jwt_required()
def toggle_individual_chat_lock(conversation_id):
    user, err = _get_active_user()
    if err:
        return err

    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=user.id,
    ).first()
    if not membership:
        return jsonify({"success": False, "message": "You are not a member of this conversation."}), 403

    sec = get_personal_chat_security(user.id)
    if not sec:
        return jsonify({
            "success": False,
            "setup_required": True,
            "message": "Set a Lock Vault password first before locking individual chats.",
        }), 400

    data = request.get_json(silent=True) or {}
    target_locked = bool(data.get("is_locked"))

    # Unlocking an individually locked chat ALWAYS requires an unlocked Lock Vault session!
    if not target_locked and is_personal_chat_locked(user.id):
        return jsonify({
            "success": False,
            "locked": True,
            "message": "Unlock Lock Vault before removing protection from this chat.",
        }), 423

    membership.is_locked = target_locked
    membership.locked_at = datetime.now(timezone.utc) if target_locked else None
    db.session.commit()

    return jsonify({
        "success": True,
        "conversation_id": conversation_id,
        "is_locked": bool(membership.is_locked),
        "global_lock_enabled": bool(sec.global_lock_enabled),
        "message": (
            "Chat moved to Lock Vault."
            if target_locked
            else (
                "Individual lock removed (Global Lock is still active)."
                if sec.global_lock_enabled
                else "Chat removed from Lock Vault."
            )
        ),
    }), 200
