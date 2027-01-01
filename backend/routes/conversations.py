from flask import Blueprint, current_app, request, jsonify, send_file
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy import func
from sqlalchemy.orm import selectinload
from pathlib import Path
from uuid import uuid4
from werkzeug.utils import secure_filename
import json
import mimetypes
import os
import urllib.error
import urllib.parse
import urllib.request

from extensions import db, socketio
from datetime import datetime, timezone
from models import (
    Conversation,
    ConversationMember,
    User,
    Message,
    MessageHidden,
    MessageReceipt,
    MessageReaction,
    MessageReminder,
    SavedMessage,
)
from services.attachment_storage import (
    AttachmentSecurityError,
    bytes_to_stream,
    decrypt_attachment_bytes,
    detect_mime_and_verify_signature,
    encrypt_attachment_bytes,
    get_attachment_storage,
    get_background_storage,
    sanitize_original_filename,
)
from services.encryption_service import EncryptionError, DecryptionError, encrypt_message
from services.key_manager import KeyManagementError
from services.messaging_service import (
    broadcast_to_conversation_members,
    compute_unread_count,
    create_message as create_persisted_message,
    delete_message_record,
    mark_conversation_read,
    serialize_message,
    update_message as update_persisted_message,
    user_room_name,
    resolve_message_content,
)
from services.personal_chat_security_service import (
    get_personal_chat_security,
    is_personal_chat_locked,
)
from services.presence_service import get_online_user_ids, is_user_online
from services.rbac_service import verify_conversation_access
conversations_bp = Blueprint(
    "conversations",
    __name__,
    url_prefix="/api/conversations"
)


def _get_json_dict():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return None
    return data


def _get_active_user_id():
    """Validate the JWT caller exists and is active."""
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({
            "success": False,
            "message": "Invalid authentication token"
        }), 401)

    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({
            "success": False,
            "message": "User account is unavailable or inactive"
        }), 403)

    return user_id, None


def _is_conv_protected_for_user(conversation, membership, user_id):
    """
    Unified Lock Vault Priority Rules:
    1. If vault is unlocked (or unconfigured), conversation is accessible.
    2. Global Lock ON -> ALL eligible personal & group chats are protected.
    3. Global Lock OFF -> ONLY individually locked chats (membership.is_locked) are protected.
    """
    sec = get_personal_chat_security(user_id)
    if not sec:
        return False
    if not is_personal_chat_locked(user_id):
        return False
    if getattr(sec, "global_lock_enabled", False):
        return True
    if membership is not None and getattr(membership, "is_locked", False):
        return True
    return False


def _parse_int_id(value):
    if isinstance(value, bool):
        raise ValueError("Boolean is not a valid ID")
    return int(value)


def _escape_like(value):
    return (
        value
        .replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )


def _serialize_message(message, include_sender_name=False):
    return serialize_message(message, include_sender_name=include_sender_name)


# ==========================================
# CREATE PERSONAL CONVERSATION
# ==========================================

@conversations_bp.route("/personal", methods=["POST"])
@jwt_required()
def create_personal_conversation():

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    receiver_id = data.get("receiver_id")

    if receiver_id is None or receiver_id == "":
        return jsonify({
            "success": False,
            "message": "receiver_id is required"
        }), 400

    try:
        receiver_id = _parse_int_id(receiver_id)
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Invalid receiver_id"
        }), 400

    if receiver_id == current_user_id:
        return jsonify({
            "success": False,
            "message": "You cannot create a personal chat with yourself"
        }), 400

    receiver = db.session.get(User, receiver_id)

    if not receiver or not receiver.is_active:
        return jsonify({
            "success": False,
            "message": "User not found or inactive"
        }), 404

    # Check existing personal conversation containing exactly these two users
    existing_conversation = (
        db.session.query(Conversation)
        .join(ConversationMember)
        .filter(
            Conversation.conversation_type == "personal",
            Conversation.workspace_id.is_(None),
            ConversationMember.user_id.in_(
                [current_user_id, receiver_id]
            )
        )
        .group_by(Conversation.id)
        .having(
            db.func.count(db.distinct(ConversationMember.user_id)) == 2
        )
        .first()
    )

    if existing_conversation:
        return jsonify({
            "success": True,
            "message": "Personal conversation already exists",
            "conversation_id": existing_conversation.id
        }), 200

    from services.block_service import is_blocked_between
    if is_blocked_between(current_user_id, receiver_id):
        return jsonify({
            "success": False,
            "message": "Cannot start a new conversation because a block is active between you and this user."
        }), 403

    try:
        conversation = Conversation(
            conversation_type="personal",
            created_by=current_user_id
        )

        db.session.add(conversation)
        db.session.flush()

        members = [
            ConversationMember(
                conversation_id=conversation.id,
                user_id=current_user_id,
                role="member"
            ),
            ConversationMember(
                conversation_id=conversation.id,
                user_id=receiver_id,
                role="member"
            )
        ]

        db.session.add_all(members)
        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Personal conversation created successfully",
            "conversation_id": conversation.id
        }), 201

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Failed to create conversation"
        }), 500


# ==========================================
# GET ALL CONVERSATIONS
# ==========================================

@conversations_bp.route("/", methods=["GET"])
@jwt_required()
def get_conversations():

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    sec_obj = get_personal_chat_security(current_user_id)
    vault_locked = is_personal_chat_locked(current_user_id)
    global_lock_on = bool(sec_obj and getattr(sec_obj, "global_lock_enabled", False))
    personal_chats_locked = bool(vault_locked and global_lock_on)

    base_conv_query = (
        db.session.query(Conversation)
        .join(
            ConversationMember,
            Conversation.id == ConversationMember.conversation_id
        )
        .options(
            selectinload(Conversation.members).selectinload(ConversationMember.user)
        )
        .filter(
            ConversationMember.user_id == current_user_id,
            Conversation.workspace_id.is_(None),
        )
    )
    # Unified Lock Vault:
    # - Global Lock ON & vault locked -> omit ALL personal & group conversations (never load/decrypt!)
    # - Global Lock OFF & vault locked -> omit individually locked conversations only
    if vault_locked:
        if global_lock_on:
            base_conv_query = base_conv_query.filter(Conversation.id == -1)
        else:
            base_conv_query = base_conv_query.filter(ConversationMember.is_locked.is_(False))

    conversations = (
        base_conv_query
        .order_by(
            func.coalesce(Conversation.last_message_at, Conversation.created_at).desc(),
            Conversation.id.desc(),
        )
        .all()
    )

    conv_ids = [c.id for c in conversations]
    last_messages_by_conv = {}

    if conv_ids:
        latest_msg_ids_subq = (
            db.session.query(func.max(Message.id).label("max_id"))
            .filter(Message.conversation_id.in_(conv_ids))
            .group_by(Message.conversation_id)
            .subquery()
        )
        latest_messages = (
            Message.query.options(
                selectinload(Message.sender),
                selectinload(Message.conversation),
                selectinload(Message.receipts).selectinload(MessageReceipt.user),
            )
            .filter(Message.id.in_(db.select(latest_msg_ids_subq.c.max_id)))
            .all()
        )
        try:
            for msg in latest_messages:
                last_messages_by_conv[msg.conversation_id] = serialize_message(
                    msg,
                    include_sender_name=True,
                )
        except (EncryptionError, KeyManagementError):
            current_app.logger.warning("Failed to decrypt conversation preview message")
            return jsonify({
                "success": False,
                "message": "Unable to decrypt conversation messages."
            }), 500

    result = []
    online_user_ids = get_online_user_ids() if conversations else set()

    for conversation in conversations:
        participants = []
        current_membership = None

        for member in conversation.members:
            if member.user_id == current_user_id:
                current_membership = member
            user = member.user
            if user:
                participants.append({
                    "id": user.id,
                    "full_name": user.full_name,
                    "email": user.email,
                    "profile_picture": user.profile_picture,
                    "bio": getattr(user, "bio", None),
                    "is_online": user.id in online_user_ids,
                    "last_seen_at": (
                        user.last_seen_at.isoformat() if user.last_seen_at else None
                    ),
                })

        last_msg = last_messages_by_conv.get(conversation.id)
        last_activity = (
            conversation.last_message_at.isoformat()
            if conversation.last_message_at
            else (last_msg["created_at"] if last_msg else conversation.created_at.isoformat())
        )
        unread_count = compute_unread_count(
            conversation.id,
            current_user_id,
            current_membership.last_read_message_id if current_membership else None,
        )

        is_archived = bool(current_membership.is_archived) if current_membership else False
        archived_filter = (request.args.get("archived") or "all").strip().lower()
        if archived_filter == "true" and not is_archived:
            continue
        if archived_filter == "false" and is_archived:
            continue

        result.append({
            "conversation_id": conversation.id,
            "conversation_type": conversation.conversation_type,
            "name": conversation.name,
            "created_at": conversation.created_at.isoformat(),
            "last_message_at": last_activity,
            "last_message": last_msg,
            "unread_count": unread_count,
            "is_muted": bool(current_membership.is_muted) if current_membership else False,
            "is_archived": is_archived,
            "is_locked": bool(getattr(current_membership, "is_locked", False)) if current_membership else False,
            "archived_at": (
                current_membership.archived_at.isoformat()
                if current_membership and current_membership.archived_at
                else None
            ),
            "disappearing_seconds": conversation.disappearing_seconds or 0,
            "participants": participants,
        })

    return jsonify({
        "success": True,
        "personal_chats_locked": personal_chats_locked,
        "global_lock_enabled": global_lock_on,
        "vault_locked": vault_locked,
        "total_conversations": len(result),
        "conversations": result
    }), 200


# ==========================================
# SEND MESSAGE
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/messages",
    methods=["POST"]
)
@jwt_required()
def send_message(conversation_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    conv_check = db.session.get(Conversation, conversation_id)
    mem_check = ConversationMember.query.filter_by(conversation_id=conversation_id, user_id=current_user_id).first()
    if conv_check and _is_conv_protected_for_user(conv_check, mem_check, current_user_id):
        return jsonify({
            "success": False,
            "locked": True,
            "personal_chats_locked": True,
            "message": "This conversation is locked in your Lock Vault.",
        }), 423

    msg_data, already_existed, err_msg, status_code = create_persisted_message(
        conversation_id=conversation_id,
        sender_id=current_user_id,
        content=data.get("content"),
        client_message_id=data.get("client_message_id"),
        online_user_ids=get_online_user_ids(),
        reply_to_message_id=data.get("reply_to_message_id"),
    )

    if err_msg:
        return jsonify({
            "success": False,
            "message": err_msg
        }), status_code

    if not already_existed:
        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "new_message",
            msg_data,
        )

    return jsonify({
        "success": True,
        "message": "Message sent successfully",
        "duplicate": already_existed,
        "data": msg_data,
    }), (200 if already_existed else 201)


# ==========================================
# GET MESSAGE HISTORY
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/messages",
    methods=["GET"]
)
@jwt_required()
def get_messages(conversation_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return jsonify({
            "success": False,
            "message": access_err
        }), access_status

    if _is_conv_protected_for_user(conversation, _membership, current_user_id):
        return jsonify({
            "success": False,
            "locked": True,
            "personal_chats_locked": True,
            "message": "This conversation is locked in your Lock Vault.",
        }), 423

    after_id_raw = request.args.get("after_id")
    after_id = None
    if after_id_raw is not None and after_id_raw != "":
        try:
            after_id = _parse_int_id(after_id_raw)
            if after_id < 0:
                raise ValueError("Negative after_id")
        except (ValueError, TypeError):
            return jsonify({
                "success": False,
                "message": "Invalid after_id"
            }), 400

    before_id_raw = request.args.get("before_id")
    before_id = None
    if before_id_raw is not None and before_id_raw != "":
        try:
            before_id = _parse_int_id(before_id_raw)
            if before_id <= 0:
                raise ValueError("Non-positive before_id")
        except (ValueError, TypeError):
            return jsonify({
                "success": False,
                "message": "Invalid before_id"
            }), 400

    limit_raw = request.args.get("limit")
    limit = None
    if limit_raw is not None and limit_raw != "":
        try:
            limit = _parse_int_id(limit_raw)
            if limit < 1 or limit > 200:
                raise ValueError("Limit out of range")
        except (ValueError, TypeError):
            return jsonify({
                "success": False,
                "message": "Invalid limit (must be between 1 and 200)"
            }), 400

    hidden_subq = (
        db.session.query(MessageHidden.message_id)
        .filter(MessageHidden.user_id == current_user_id)
        .subquery()
    )
    now_utc = datetime.now(timezone.utc)
    query = (
        Message.query
        .options(
            selectinload(Message.sender),
            selectinload(Message.conversation),
            selectinload(Message.receipts).selectinload(MessageReceipt.user),
        )
        .filter(
            Message.conversation_id == conversation_id,
            ~Message.id.in_(db.select(hidden_subq.c.message_id)),
            db.or_(Message.expires_at.is_(None), Message.expires_at > now_utc),
        )
    )
    if after_id is not None:
        query = query.filter(Message.id > after_id)
    if before_id is not None:
        query = query.filter(Message.id < before_id)

    has_more = False
    if limit is not None:
        # Fetch newest matching page first, then restore ascending chronological order
        paged_desc = (
            query
            .order_by(
                Message.created_at.desc(),
                Message.id.desc()
            )
            .limit(limit + 1)
            .all()
        )
        has_more = len(paged_desc) > limit
        messages = list(reversed(paged_desc[:limit]))
    else:
        messages = (
            query
            .order_by(
                Message.created_at.asc(),
                Message.id.asc()
            )
            .all()
        )

    try:
        message_list = [
            _serialize_message(message, include_sender_name=True)
            for message in messages
        ]
    except (EncryptionError, KeyManagementError):
        current_app.logger.warning(
            "Failed to decrypt messages for conversation_id=%s",
            conversation_id,
        )
        return jsonify({
            "success": False,
            "message": "Unable to decrypt message content."
        }), 500

    return jsonify({
        "success": True,
        "conversation_id": conversation_id,
        "total_messages": len(message_list),
        "has_more": has_more,
        "messages": message_list
    }), 200


# ==========================================
# MARK CONVERSATION READ
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/read",
    methods=["POST"]
)
@jwt_required()
def mark_read_route(conversation_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = request.get_json(silent=True) or {}
    up_to_id = data.get("up_to_message_id") if isinstance(data, dict) else None
    if up_to_id is not None:
        try:
            up_to_id = _parse_int_id(up_to_id)
        except (ValueError, TypeError):
            return jsonify({
                "success": False,
                "message": "Invalid up_to_message_id"
            }), 400

    result, err_msg, status_code = mark_conversation_read(
        conversation_id=conversation_id,
        user_id=current_user_id,
        up_to_message_id=up_to_id,
    )

    if err_msg:
        return jsonify({
            "success": False,
            "message": err_msg
        }), status_code

    if result["message_ids"]:
        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "messages_read",
            result,
            exclude_user_id=current_user_id,
        )

    socketio.emit(
        "unread_updated",
        {
            "conversation_id": conversation_id,
            "workspace_id": result.get("workspace_id"),
            "unread_count": result["unread_count"],
            "last_read_message_id": result["last_read_message_id"],
            "last_read_at": result["read_at"],
        },
        to=user_room_name(current_user_id),
    )

    return jsonify({
        "success": True,
        "data": result
    }), 200


# ==========================================
# EDIT MESSAGE
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>",
    methods=["PUT"]
)
@jwt_required()
def edit_message(conversation_id, message_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    conv_check = db.session.get(Conversation, conversation_id)
    mem_check = ConversationMember.query.filter_by(conversation_id=conversation_id, user_id=current_user_id).first()
    if conv_check and _is_conv_protected_for_user(conv_check, mem_check, current_user_id):
        return jsonify({
            "success": False,
            "locked": True,
            "personal_chats_locked": True,
            "message": "This conversation is locked in your Lock Vault.",
        }), 423

    updated_data, err_msg, status_code = update_persisted_message(
        conversation_id=conversation_id,
        message_id=message_id,
        current_user_id=current_user_id,
        content=data.get("content"),
    )

    if err_msg:
        return jsonify({
            "success": False,
            "message": err_msg
        }), status_code

    broadcast_to_conversation_members(
        socketio,
        conversation_id,
        "message_updated",
        updated_data,
    )

    return jsonify({
        "success": True,
        "message": "Message updated successfully",
        "data": updated_data
    }), 200


# ==========================================
# DELETE MESSAGE
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>",
    methods=["DELETE"]
)
@jwt_required()
def delete_message(conversation_id, message_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    conv_check = db.session.get(Conversation, conversation_id)
    mem_check = ConversationMember.query.filter_by(conversation_id=conversation_id, user_id=current_user_id).first()
    if conv_check and _is_conv_protected_for_user(conv_check, mem_check, current_user_id):
        return jsonify({
            "success": False,
            "locked": True,
            "personal_chats_locked": True,
            "message": "This conversation is locked in your Lock Vault.",
        }), 423

    attachment_message = Message.query.filter_by(id=message_id, conversation_id=conversation_id).first()
    attachment_storage_name = attachment_message.attachment_storage_name if attachment_message else None
    deleted_payload, err_msg, status_code = delete_message_record(
        conversation_id=conversation_id,
        message_id=message_id,
        current_user_id=current_user_id,
    )

    if err_msg:
        return jsonify({
            "success": False,
            "message": err_msg
        }), status_code

    if attachment_storage_name:
        try:
            get_attachment_storage(current_app).delete(attachment_storage_name)
        except Exception:
            current_app.logger.exception("Could not remove deleted chat attachment")

    broadcast_to_conversation_members(
        socketio,
        conversation_id,
        "message_deleted",
        deleted_payload,
    )

    return jsonify({
        "success": True,
        "message": "Message deleted successfully"
    }), 200


# ==========================================
# SEARCH CONTACTS
# ==========================================

@conversations_bp.route("/contacts", methods=["GET"])
@jwt_required()
def search_contacts():

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    search_query = request.args.get("q", "").strip()

    query = User.query.filter(
        User.id != current_user_id,
        User.is_active.is_(True)
    )

    if search_query:
        escaped = _escape_like(search_query)
        pattern = f"%{escaped}%"
        query = query.filter(
            db.or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.email.ilike(pattern, escape="\\")
            )
        )

    users = query.order_by(User.full_name.asc()).limit(50).all()

    contacts = [
        {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "profile_picture": user.profile_picture
        }
        for user in users
    ]

    return jsonify({
        "success": True,
        "total_contacts": len(contacts),
        "contacts": contacts
    }), 200


# ==========================================
# GROUP CHAT APIs
# ==========================================

@conversations_bp.route("/groups", methods=["POST"])
@jwt_required()
def create_group():

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    name = data.get("name")
    member_ids = data.get("member_ids", [])

    if not isinstance(name, str) or not name.strip():
        return jsonify({
            "success": False,
            "message": "Group name is required"
        }), 400

    name = name.strip()

    if len(name) > 80:
        return jsonify({
            "success": False,
            "message": "Group name cannot exceed 80 characters"
        }), 400

    # Validate member IDs
    if not isinstance(member_ids, list):
        return jsonify({
            "success": False,
            "message": "member_ids must be a list"
        }), 400

    try:
        member_ids = list(set(_parse_int_id(uid) for uid in member_ids))
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Invalid member ID"
        }), 400

    # Remove creator from selected members
    member_ids = [
        uid for uid in member_ids
        if uid != current_user_id
    ]

    if not member_ids:
        return jsonify({
            "success": False,
            "message": "Select at least one other member"
        }), 400

    # Validate all selected users
    users = User.query.filter(
        User.id.in_(member_ids),
        User.is_active.is_(True)
    ).all()

    if len(users) != len(member_ids):
        return jsonify({
            "success": False,
            "message": "One or more users are invalid or inactive"
        }), 400

    try:
        # Create group
        group = Conversation(
            name=name,
            conversation_type="group",
            created_by=current_user_id
        )

        db.session.add(group)
        db.session.flush()

        # Creator becomes admin
        memberships = [
            ConversationMember(
                conversation_id=group.id,
                user_id=current_user_id,
                role="admin"
            )
        ]

        # Add selected members
        for user_id in member_ids:
            memberships.append(
                ConversationMember(
                    conversation_id=group.id,
                    user_id=user_id,
                    role="member"
                )
            )

        db.session.add_all(memberships)
        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Group created successfully",
            "conversation_id": group.id,
            "group_name": group.name
        }), 201

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Failed to create group"
        }), 500


# ==========================================
# GET GROUP MEMBERS
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/members",
    methods=["GET"]
)
@jwt_required()
def get_group_members(conversation_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    group = db.session.get(Conversation, conversation_id)

    if not group or group.conversation_type != "group":
        return jsonify({
            "success": False,
            "message": "Group not found"
        }), 404

    # Verify membership
    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=current_user_id
    ).first()

    if not membership:
        return jsonify({
            "success": False,
            "message": "You are not a group member"
        }), 403

    members = (
        ConversationMember.query
        .options(selectinload(ConversationMember.user))
        .filter_by(conversation_id=conversation_id)
        .all()
    )

    result = []

    for member in members:
        user = member.user

        if user:
            result.append({
                "id": user.id,
                "full_name": user.full_name,
                "email": user.email,
                "profile_picture": user.profile_picture,
                "bio": getattr(user, "bio", None),
                "role": member.role
            })

    return jsonify({
        "success": True,
        "group_id": conversation_id,
        "group_name": group.name,
        "total_members": len(result),
        "members": result
    }), 200


# ==========================================
# ADD GROUP MEMBERS
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/members",
    methods=["POST"]
)
@jwt_required()
def add_group_members(conversation_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    member_ids = data.get("member_ids", [])

    if not isinstance(member_ids, list) or not member_ids:
        return jsonify({
            "success": False,
            "message": "Select at least one member"
        }), 400

    try:
        member_ids = list(set(_parse_int_id(uid) for uid in member_ids))
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Invalid member ID"
        }), 400

    group = db.session.get(Conversation, conversation_id)

    if not group or group.conversation_type != "group":
        return jsonify({
            "success": False,
            "message": "Group not found"
        }), 404

    # Only admins can add members
    admin = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=current_user_id,
        role="admin"
    ).first()

    if not admin:
        return jsonify({
            "success": False,
            "message": "Only group admins can add members"
        }), 403

    existing_members = ConversationMember.query.filter(
        ConversationMember.conversation_id == conversation_id,
        ConversationMember.user_id.in_(member_ids)
    ).all()

    existing_ids = {m.user_id for m in existing_members}

    new_ids = [
        uid for uid in member_ids
        if uid not in existing_ids
    ]

    if current_user_id in new_ids:
        new_ids.remove(current_user_id)

    if not new_ids:
        return jsonify({
            "success": False,
            "message": "All selected users are already members"
        }), 400

    users = User.query.filter(
        User.id.in_(new_ids),
        User.is_active.is_(True)
    ).all()

    if len(users) != len(new_ids):
        return jsonify({
            "success": False,
            "message": "One or more users are invalid or inactive"
        }), 400

    try:
        for user_id in new_ids:
            db.session.add(
                ConversationMember(
                    conversation_id=conversation_id,
                    user_id=user_id,
                    role="member"
                )
            )

        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Members added successfully",
            "added_members": len(new_ids)
        }), 200

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Failed to add members"
        }), 500


# ==========================================
# REMOVE GROUP MEMBER
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/members/<int:user_id>",
    methods=["DELETE"]
)
@jwt_required()
def remove_group_member(conversation_id, user_id):

    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    group = db.session.get(Conversation, conversation_id)

    if not group or group.conversation_type != "group":
        return jsonify({
            "success": False,
            "message": "Group not found"
        }), 404

    # Verify admin
    admin = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=current_user_id,
        role="admin"
    ).first()

    if not admin:
        return jsonify({
            "success": False,
            "message": "Only group admins can remove members"
        }), 403

    # Prevent removing the group creator
    if user_id == group.created_by:
        return jsonify({
            "success": False,
            "message": "Group creator cannot be removed"
        }), 400

    member = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=user_id
    ).first()

    if not member:
        return jsonify({
            "success": False,
            "message": "Member not found in this group"
        }), 404

    try:
        db.session.delete(member)
        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Member removed successfully"
        }), 200

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Failed to remove member"
        }), 500


# ==========================================
# MESSAGE INTERACTIONS
# ==========================================

def _get_accessible_message(conversation_id, message_id, user_id):
    """Return a message only after verifying conversation membership."""
    _conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, user_id
    )
    if access_err:
        return None, access_err, access_status

    message = (
        Message.query
        .options(
            selectinload(Message.sender),
            selectinload(Message.conversation),
            selectinload(Message.receipts).selectinload(MessageReceipt.user),
            selectinload(Message.reactions).selectinload(MessageReaction.user),
        )
        .filter_by(id=message_id, conversation_id=conversation_id)
        .first()
    )
    if not message:
        return None, "Message not found", 404

    return message, None, 200


def _reaction_payload(message):
    return [
        {
            "user_id": reaction.user_id,
            "full_name": reaction.user.full_name if reaction.user else None,
            "emoji": reaction.emoji,
            "created_at": reaction.created_at.isoformat(),
        }
        for reaction in message.reactions
    ]


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/reactions",
    methods=["POST"]
)
@jwt_required()
def toggle_message_reaction(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    emoji = data.get("emoji")
    if not isinstance(emoji, str):
        return jsonify({"success": False, "message": "emoji must be a string"}), 400

    emoji = emoji.strip()
    if not emoji or len(emoji) > 32:
        return jsonify({"success": False, "message": "Invalid emoji"}), 400

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    existing = MessageReaction.query.filter_by(
        message_id=message_id,
        user_id=current_user_id,
        emoji=emoji,
    ).first()

    try:
        if existing:
            db.session.delete(existing)
            action = "removed"
        else:
            db.session.add(MessageReaction(
                message_id=message_id,
                user_id=current_user_id,
                emoji=emoji,
            ))
            action = "added"

        db.session.commit()

        message = (
            Message.query
            .options(selectinload(Message.reactions).selectinload(MessageReaction.user))
            .filter_by(id=message_id, conversation_id=conversation_id)
            .first()
        )
        payload = {
            "conversation_id": conversation_id,
            "message_id": message_id,
            "user_id": current_user_id,
            "action": action,
            "reactions": _reaction_payload(message),
        }
        broadcast_to_conversation_members(
            socketio, conversation_id, "message_reactions_updated", payload
        )
        return jsonify({"success": True, "data": payload}), 200

    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to update message reaction")
        return jsonify({"success": False, "message": "Failed to update reaction"}), 500


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/pin",
    methods=["PUT"]
)
@jwt_required()
def pin_message(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    try:
        now = datetime.now(timezone.utc)
        message.is_pinned = True
        message.pinned_by = current_user_id
        message.pinned_at = now
        db.session.commit()

        payload = {
            "conversation_id": conversation_id,
            "message_id": message_id,
            "is_pinned": True,
            "pinned_by": current_user_id,
            "pinned_at": now.isoformat(),
        }
        broadcast_to_conversation_members(
            socketio, conversation_id, "message_pin_updated", payload
        )
        return jsonify({"success": True, "data": payload}), 200

    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to pin message")
        return jsonify({"success": False, "message": "Failed to pin message"}), 500


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/pin",
    methods=["DELETE"]
)
@jwt_required()
def unpin_message(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    try:
        message.is_pinned = False
        message.pinned_by = None
        message.pinned_at = None
        db.session.commit()

        payload = {
            "conversation_id": conversation_id,
            "message_id": message_id,
            "is_pinned": False,
            "pinned_by": None,
            "pinned_at": None,
        }
        broadcast_to_conversation_members(
            socketio, conversation_id, "message_pin_updated", payload
        )
        return jsonify({"success": True, "data": payload}), 200

    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to unpin message")
        return jsonify({"success": False, "message": "Failed to unpin message"}), 500


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/save",
    methods=["POST"]
)
@jwt_required()
def save_message(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    existing = SavedMessage.query.filter_by(
        message_id=message_id,
        user_id=current_user_id,
    ).first()

    if existing:
        return jsonify({
            "success": True,
            "message": "Message already saved",
            "saved": True,
        }), 200

    try:
        saved = SavedMessage(
            message_id=message_id,
            user_id=current_user_id,
        )
        db.session.add(saved)
        db.session.commit()
        return jsonify({
            "success": True,
            "message": "Message saved successfully",
            "saved": True,
            "saved_at": saved.saved_at.isoformat(),
        }), 201

    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to save message")
        return jsonify({"success": False, "message": "Failed to save message"}), 500


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/save",
    methods=["DELETE"]
)
@jwt_required()
def unsave_message(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    saved = SavedMessage.query.filter_by(
        message_id=message_id,
        user_id=current_user_id,
    ).first()

    if not saved:
        return jsonify({"success": True, "saved": False}), 200

    try:
        db.session.delete(saved)
        db.session.commit()
        return jsonify({
            "success": True,
            "message": "Message removed from saved messages",
            "saved": False,
        }), 200

    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to unsave message")
        return jsonify({"success": False, "message": "Failed to remove saved message"}), 500


@conversations_bp.route("/saved", methods=["GET"])
@jwt_required()
def get_saved_messages():
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    hidden_subq = (
        db.session.query(MessageHidden.message_id)
        .filter(MessageHidden.user_id == current_user_id)
        .subquery()
    )
    saved_rows = (
        SavedMessage.query
        .join(Message, SavedMessage.message_id == Message.id)
        .join(ConversationMember, ConversationMember.conversation_id == Message.conversation_id)
        .filter(
            SavedMessage.user_id == current_user_id,
            ConversationMember.user_id == current_user_id,
            ~Message.id.in_(db.select(hidden_subq.c.message_id)),
        )
        .options(
            selectinload(SavedMessage.message).selectinload(Message.sender),
            selectinload(SavedMessage.message).selectinload(Message.conversation),
        )
        .order_by(SavedMessage.saved_at.desc())
        .all()
    )

    result = []
    try:
        for saved in saved_rows:
            message = saved.message
            result.append({
                "saved_id": saved.id,
                "saved_at": saved.saved_at.isoformat(),
                "message": serialize_message(message, include_sender_name=True),
            })
    except (EncryptionError, DecryptionError, KeyManagementError):
        current_app.logger.exception("Failed to decrypt a saved message")
        return jsonify({
            "success": False,
            "message": "Unable to decrypt saved message content",
        }), 500

    return jsonify({
        "success": True,
        "total": len(result),
        "saved_messages": result,
    }), 200


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/reply",
    methods=["POST"]
)
@jwt_required()
def reply_to_message(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    original, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    created_data, duplicate, err_msg, status_code = create_persisted_message(
        conversation_id=conversation_id,
        sender_id=current_user_id,
        content=data.get("content"),
        client_message_id=data.get("client_message_id"),
        online_user_ids=get_online_user_ids(),
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    reply = Message.query.filter_by(
        id=created_data["id"],
        conversation_id=conversation_id,
    ).first()

    if not reply:
        return jsonify({"success": False, "message": "Reply message not found"}), 500

    try:
        if reply.reply_to_message_id not in (None, message_id):
            return jsonify({
                "success": False,
                "message": "Client message ID already belongs to another message",
            }), 409

        reply.reply_to_message_id = message_id
        db.session.commit()

        payload = dict(created_data)
        payload["reply_to_message_id"] = message_id
        payload["reply_to"] = {
            "id": original.id,
            "sender_id": original.sender_id,
            "sender_name": original.sender.full_name if original.sender else None,
            "content": resolve_message_content(original),
        }

        if not duplicate:
            broadcast_to_conversation_members(
                socketio, conversation_id, "new_message", payload
            )

        return jsonify({
            "success": True,
            "message": "Reply sent successfully",
            "data": payload,
        }), 200 if duplicate else 201

    except (EncryptionError, DecryptionError, KeyManagementError):
        db.session.rollback()
        current_app.logger.exception("Failed to resolve replied-to message")
        return jsonify({"success": False, "message": "Unable to decrypt message content"}), 500
    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to save reply reference")
        return jsonify({"success": False, "message": "Failed to send reply"}), 500


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/forward",
    methods=["POST"]
)
@jwt_required()
def forward_message(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    source, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    target_raw = data.get("target_conversation_id")
    try:
        target_conversation_id = _parse_int_id(target_raw)
        if target_conversation_id <= 0:
            raise ValueError("Invalid target conversation")
    except (ValueError, TypeError):
        return jsonify({
            "success": False,
            "message": "Valid target_conversation_id is required",
        }), 400

    _target, _membership, target_err, target_status = verify_conversation_access(
        target_conversation_id, current_user_id
    )
    if target_err:
        return jsonify({"success": False, "message": target_err}), target_status

    try:
        source_content = resolve_message_content(source)
    except (EncryptionError, DecryptionError, KeyManagementError):
        current_app.logger.exception("Failed to decrypt source message for forwarding")
        return jsonify({
            "success": False,
            "message": "Unable to decrypt message content",
        }), 500

    forwarded_data, duplicate, err_msg, status_code = create_persisted_message(
        conversation_id=target_conversation_id,
        sender_id=current_user_id,
        content=source_content,
        client_message_id=data.get("client_message_id"),
        online_user_ids=get_online_user_ids(),
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    forwarded = Message.query.filter_by(
        id=forwarded_data["id"],
        conversation_id=target_conversation_id,
    ).first()

    if not forwarded:
        return jsonify({"success": False, "message": "Forwarded message not found"}), 500

    try:
        if forwarded.forwarded_from_message_id not in (None, message_id):
            return jsonify({
                "success": False,
                "message": "Client message ID already belongs to another message",
            }), 409

        forwarded.forwarded_from_message_id = message_id
        db.session.commit()

        payload = dict(forwarded_data)
        payload["forwarded_from_message_id"] = message_id
        payload["is_forwarded"] = True

        if not duplicate:
            broadcast_to_conversation_members(
                socketio, target_conversation_id, "new_message", payload
            )

        return jsonify({
            "success": True,
            "message": "Message forwarded successfully",
            "data": payload,
        }), 200 if duplicate else 201

    except Exception:
        db.session.rollback()
        current_app.logger.exception("Failed to save forwarded message reference")
        return jsonify({"success": False, "message": "Failed to forward message"}), 500


# ==========================================
# PRIVATE FILE / VOICE ATTACHMENTS
# ==========================================

MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024
MAX_VOICE_BYTES = 10 * 1024 * 1024
ALLOWED_CHAT_EXTENSIONS = {
    "png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "csv",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip",
    "mp3", "m4a", "wav", "ogg", "webm", "mp4",
}
ALLOWED_VOICE_MIMES = {"audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/aac"}

def _private_chat_upload_dir():
    configured = current_app.config.get("CHAT_UPLOAD_DIR")
    folder = Path(configured) if configured else Path(current_app.instance_path) / "chat_uploads"
    folder.mkdir(parents=True, exist_ok=True)
    return folder

def _has_valid_file_signature(payload, ext):
    if ext == "png":
        return payload.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in {"jpg", "jpeg"}:
        return payload.startswith(b"\xff\xd8\xff")
    if ext == "gif":
        return payload.startswith((b"GIF87a", b"GIF89a"))
    if ext == "webp":
        return len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WEBP"
    if ext == "pdf":
        return payload.startswith(b"%PDF-")
    if ext in {"zip", "docx", "xlsx", "pptx"}:
        return payload.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08"))
    if ext == "webm":
        return payload.startswith(b"\x1a\x45\xdf\xa3")
    if ext == "ogg":
        return payload.startswith(b"OggS")
    if ext == "wav":
        return len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WAVE"
    if ext in {"mp4", "m4a"}:
        return len(payload) >= 8 and payload[4:8] in {b"ftyp", b"moov", b"mdat"}
    if ext == "mp3":
        return payload.startswith(b"ID3") or (len(payload) >= 2 and payload[0] == 0xFF and (payload[1] & 0xE0) == 0xE0)
    return True


def _allowed_attachment(filename, mime_type, message_type):
    extension = Path(filename).suffix.lower().lstrip(".")
    mime = (mime_type or "application/octet-stream").split(";")[0].strip().lower()
    if message_type == "voice":
        return mime in ALLOWED_VOICE_MIMES and extension in {"webm", "ogg", "m4a", "mp3", "wav", "aac"}
    return extension in ALLOWED_CHAT_EXTENSIONS

@conversations_bp.route("/<int:conversation_id>/attachments", methods=["POST"])
@jwt_required()
def upload_chat_attachment(conversation_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, _membership, access_err, access_status = verify_conversation_access(conversation_id, user_id)
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status
    from services.block_service import check_personal_conversation_block
    is_blocked, block_reason = check_personal_conversation_block(_conversation, user_id)
    if is_blocked:
        return jsonify({"success": False, "message": block_reason}), 403
    max_bytes = MAX_VOICE_BYTES if (request.form.get("message_type") or "file").strip().lower() == "voice" else MAX_CHAT_FILE_BYTES
    if request.content_length is not None and request.content_length > max_bytes + 1024 * 1024:
        return jsonify({"success": False, "message": "Upload is larger than the allowed limit"}), 413
    uploaded = request.files.get("file")
    if uploaded is None or not uploaded.filename:
        return jsonify({"success": False, "message": "Choose a file to upload"}), 400
    message_type = (request.form.get("message_type") or "file").strip().lower()
    if message_type not in {"file", "voice"}:
        return jsonify({"success": False, "message": "Invalid attachment type"}), 400
    original_name = sanitize_original_filename(uploaded.filename)
    if not original_name:
        return jsonify({"success": False, "message": "Invalid or unsafe file name"}), 400
    ext = Path(original_name).suffix.lower().lstrip(".")
    max_bytes = MAX_VOICE_BYTES if message_type == "voice" else MAX_CHAT_FILE_BYTES
    payload = uploaded.stream.read(max_bytes + 1)
    if not payload:
        return jsonify({"success": False, "message": "The selected file is empty"}), 400
    if len(payload) > max_bytes:
        return jsonify({"success": False, "message": f"File exceeds the {max_bytes // (1024 * 1024)} MB limit"}), 413
    try:
        # Never trust browser Content-Type: detect canonical MIME strictly from bytes + extension.
        mime_type = detect_mime_and_verify_signature(payload, ext, message_type=message_type)
    except AttachmentSecurityError as exc:
        return jsonify({"success": False, "message": str(exc)}), 415
    reply_raw = request.form.get("reply_to_message_id")
    reply_id = None
    if reply_raw:
        try:
            reply_id = int(reply_raw)
            if reply_id <= 0:
                raise ValueError
        except (TypeError, ValueError):
            return jsonify({"success": False, "message": "Invalid reply target"}), 400
        if not Message.query.filter_by(id=reply_id, conversation_id=conversation_id).first():
            return jsonify({"success": False, "message": "Reply target not found"}), 404
    caption = (request.form.get("caption") or "").strip()[:2000]
    one_time_view = (request.form.get("one_time_view") or "").strip().lower() in {"1", "true", "yes", "on"}
    if one_time_view and _conversation.conversation_type != "personal":
        return jsonify({"success": False, "message": "One-time view is currently available in personal chats only"}), 400
    client_id = (request.form.get("client_message_id") or "").strip()[:64] or None
    if client_id:
        existing = Message.query.filter_by(conversation_id=conversation_id, sender_id=user_id, client_message_id=client_id).first()
        if existing:
            return jsonify({"success": True, "duplicate": True, "data": serialize_message(existing, include_sender_name=True)}), 200
    storage_name = f"{uuid4().hex}.{ext}"
    storage = None
    stored_written = False
    try:
        storage = get_attachment_storage(current_app)
        encrypted_blob = encrypt_attachment_bytes(
            payload,
            conversation_id=conversation_id,
            sender_id=user_id,
            storage_name=storage_name,
            app_config=current_app.config,
        )
        storage.put_bytes(storage_name, encrypted_blob, content_type="application/octet-stream")
        stored_written = True
        now = datetime.now(timezone.utc)
        encrypted_caption = encrypt_message(
            caption, conversation_id=conversation_id, sender_id=user_id
        ) if caption else None
        message = Message(
            conversation_id=conversation_id, sender_id=user_id, content=None,
            content_ciphertext=encrypted_caption["ciphertext"] if encrypted_caption else None,
            content_nonce=encrypted_caption["nonce"] if encrypted_caption else None,
            encryption_key_version=encrypted_caption["key_version"] if encrypted_caption else None,
            encryption_status="encrypted" if encrypted_caption else "plaintext",
            message_type=message_type,
            client_message_id=client_id, reply_to_message_id=reply_id,
            attachment_storage_name=storage_name, attachment_original_name=original_name,
            attachment_mime_type=mime_type, attachment_size=len(payload), one_time_view=one_time_view, created_at=now,
        )
        db.session.add(message)
        conversation = db.session.get(Conversation, conversation_id)
        conversation.last_message_at = now
        db.session.commit()
        saved = Message.query.filter_by(id=message.id).first()
        payload_data = serialize_message(saved, include_sender_name=True)
        broadcast_to_conversation_members(socketio, conversation_id, "new_message", payload_data)
        return jsonify({"success": True, "duplicate": False, "data": payload_data}), 201
    except (AttachmentSecurityError, KeyManagementError) as exc:
        db.session.rollback()
        if storage is not None and stored_written:
            storage.delete(storage_name)
        return jsonify({"success": False, "message": str(exc)}), 500
    except Exception as exc:
        db.session.rollback()
        if storage is not None and stored_written:
            storage.delete(storage_name)
        current_app.logger.exception(
            "Chat attachment upload failed (exc=%s conv_id=%s)",
            type(exc).__name__,
            conversation_id,
        )
        return jsonify({"success": False, "message": "Unable to upload attachment"}), 500

@conversations_bp.route("/<int:conversation_id>/messages/<int:message_id>/attachment", methods=["GET"])
@jwt_required()
def download_chat_attachment(conversation_id, message_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, _membership, access_err, access_status = verify_conversation_access(conversation_id, user_id)
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status
    message = Message.query.filter_by(id=message_id, conversation_id=conversation_id).first()
    if not message or not message.attachment_storage_name:
        return jsonify({"success": False, "message": "Attachment not found"}), 404
    try:
        storage = get_attachment_storage(current_app)
        stored_bytes = storage.get_bytes(message.attachment_storage_name)
    except AttachmentSecurityError as exc:
        return jsonify({"success": False, "message": str(exc)}), 500
    if stored_bytes is None:
        return jsonify({"success": False, "message": "Attachment file is missing"}), 404

    try:
        decrypted_bytes, _was_encrypted = decrypt_attachment_bytes(
            stored_bytes,
            conversation_id=message.conversation_id,
            sender_id=message.sender_id,
            storage_name=message.attachment_storage_name,
            app_config=current_app.config,
        )
    except (AttachmentSecurityError, KeyManagementError):
        current_app.logger.warning(
            "Attachment decryption failed for conv_id=%s msg_id=%s",
            conversation_id,
            message_id,
        )
        return jsonify({"success": False, "message": "Attachment could not be decrypted safely"}), 500

    if message.one_time_view and user_id != message.sender_id:
        if message.one_time_viewed_at is not None:
            return jsonify({"success": False, "message": "This one-time attachment has already been viewed"}), 410
        message.one_time_viewed_by = user_id
        message.one_time_viewed_at = datetime.now(timezone.utc)
        db.session.commit()
        broadcast_to_conversation_members(
            socketio, conversation_id, "one_time_attachment_viewed",
            {"message_id": message.id, "conversation_id": conversation_id,
             "viewed_by": user_id, "viewed_at": message.one_time_viewed_at.isoformat()}
        )

    response = send_file(
        bytes_to_stream(decrypted_bytes),
        mimetype=message.attachment_mime_type or "application/octet-stream",
        as_attachment=False,
        download_name=message.attachment_original_name or "download",
        max_age=0,
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


# ==========================================
# MESSAGE TRANSLATION (EN, HI, TA, TE, ML)
# ==========================================

SUPPORTED_TRANSLATION_LANGUAGES = {
    "en": "English",
    "hi": "Hindi",
    "ta": "Tamil",
    "te": "Telugu",
    "ml": "Malayalam",
}


def _call_translation_provider(text, target_lang, source_lang="autodetect"):
    """Call configured HTTPS translation provider or MyMemory public API without faking results."""
    custom_url = (current_app.config.get("TRANSLATE_API_URL") or os.getenv("TRANSLATE_API_URL") or "").strip()
    custom_key = (current_app.config.get("TRANSLATE_API_KEY") or os.getenv("TRANSLATE_API_KEY") or "").strip()

    if custom_url:
        payload = {
            "q": text,
            "source": "auto" if source_lang == "autodetect" else source_lang,
            "target": target_lang,
            "format": "text",
        }
        if custom_key:
            payload["api_key"] = custom_key
        req = urllib.request.Request(
            custom_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        translated = data.get("translatedText") or data.get("translated_text")
        if not isinstance(translated, str) or not translated.strip():
            raise RuntimeError("Translation provider returned an empty response.")
        return translated.strip(), "configured_provider"

    query = urllib.parse.urlencode({
        "q": text[:450],
        "langpair": f"{source_lang}|{target_lang}",
    })
    url = f"https://api.mymemory.translated.net/get?{query}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "VAYNORA-Chat/1.0", "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if int(data.get("responseStatus") or 0) != 200:
        raise RuntimeError(data.get("responseDetails") or "Translation service rejected the request.")
    translated = (data.get("responseData") or {}).get("translatedText")
    if not isinstance(translated, str) or not translated.strip():
        raise RuntimeError("Translation service returned an empty result.")
    return translated.strip(), "mymemory"


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/translate",
    methods=["POST"],
)
@jwt_required()
def translate_message_route(conversation_id, message_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    data = _get_json_dict() or {}
    target_lang = str(data.get("target_lang") or "").strip().lower()
    if target_lang not in SUPPORTED_TRANSLATION_LANGUAGES:
        return jsonify({
            "success": False,
            "message": "Unsupported target language. Choose en, hi, ta, te, or ml.",
        }), 400

    try:
        original_text = resolve_message_content(message)
    except (EncryptionError, DecryptionError, KeyManagementError):
        return jsonify({
            "success": False,
            "message": "Unable to decrypt message for translation.",
        }), 500

    if not original_text or not original_text.strip():
        return jsonify({
            "success": False,
            "message": "This message has no text content to translate.",
        }), 400

    try:
        translated_text, provider = _call_translation_provider(
            original_text.strip(),
            target_lang=target_lang,
        )
        return jsonify({
            "success": True,
            "data": {
                "conversation_id": conversation_id,
                "message_id": message_id,
                "target_lang": target_lang,
                "target_language_name": SUPPORTED_TRANSLATION_LANGUAGES[target_lang],
                "original_text": original_text,
                "translated_text": translated_text,
                "provider": provider,
            },
        }), 200
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, RuntimeError):
        current_app.logger.warning(
            "Translation request failed for conv_id=%s msg_id=%s lang=%s",
            conversation_id,
            message_id,
            target_lang,
        )
        return jsonify({
            "success": False,
            "message": "Translation service is currently unavailable. Please try again later.",
        }), 503


# ==========================================
# BATCH 1: DELETE FOR ME, REMIND ME,
# PRIVATE REPLY, AND MESSAGE ACTIVITY
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/for-me",
    methods=["DELETE"],
)
@jwt_required()
def delete_message_for_me(conversation_id, message_id):
    """Hide a message strictly for the authenticated caller without affecting other members."""
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    _message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    existing = MessageHidden.query.filter_by(
        message_id=message_id,
        user_id=current_user_id,
    ).first()
    if not existing:
        try:
            db.session.add(MessageHidden(message_id=message_id, user_id=current_user_id))
            db.session.commit()
        except Exception:
            db.session.rollback()
            return jsonify({"success": False, "message": "Failed to hide message"}), 500

    # Emit ONLY to the caller's own sessions; never to other conversation members.
    socketio.emit(
        "message_hidden",
        {"conversation_id": conversation_id, "message_id": message_id},
        to=user_room_name(current_user_id),
    )
    return jsonify({
        "success": True,
        "message": "Message deleted for you",
        "data": {"conversation_id": conversation_id, "message_id": message_id},
    }), 200


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/reminders",
    methods=["POST"],
)
@jwt_required()
def create_message_reminder(conversation_id, message_id):
    """Create a private per-user reminder for an accessible message."""
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    _message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    remind_at_raw = data.get("remind_at")
    if not isinstance(remind_at_raw, str) or not remind_at_raw.strip():
        return jsonify({"success": False, "message": "remind_at is required"}), 400
    raw = remind_at_raw.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        remind_at = datetime.fromisoformat(raw)
        if remind_at.tzinfo is None:
            remind_at = remind_at.replace(tzinfo=timezone.utc)
        remind_at = remind_at.astimezone(timezone.utc)
    except ValueError:
        return jsonify({"success": False, "message": "Invalid remind_at datetime format"}), 400

    note = data.get("note")
    if note is not None:
        if not isinstance(note, str):
            return jsonify({"success": False, "message": "note must be a string"}), 400
        note = note.strip()[:300] or None

    reminder = MessageReminder(
        user_id=current_user_id,
        conversation_id=conversation_id,
        message_id=message_id,
        remind_at=remind_at,
        note=note,
        status="pending",
    )
    db.session.add(reminder)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Reminder set successfully",
        "reminder": reminder.to_dict(),
    }), 201


@conversations_bp.route("/reminders", methods=["GET"])
@jwt_required()
def list_my_reminders():
    """Return ONLY the authenticated user's private message reminders."""
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    status_filter = (request.args.get("status") or "").strip().lower()
    query = MessageReminder.query.filter(MessageReminder.user_id == current_user_id)
    if status_filter:
        if status_filter not in ("pending", "done", "dismissed"):
            return jsonify({"success": False, "message": "Invalid status filter"}), 400
        query = query.filter(MessageReminder.status == status_filter)

    reminders = query.order_by(MessageReminder.remind_at.asc(), MessageReminder.id.asc()).limit(100).all()
    return jsonify({
        "success": True,
        "total": len(reminders),
        "reminders": [r.to_dict() for r in reminders],
    }), 200


@conversations_bp.route("/reminders/<int:reminder_id>", methods=["PATCH"])
@jwt_required()
def update_my_reminder(reminder_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    reminder = db.session.get(MessageReminder, reminder_id)
    if not reminder:
        return jsonify({"success": False, "message": "Reminder not found"}), 404
    if reminder.user_id != current_user_id:
        return jsonify({"success": False, "message": "Not authorized to modify this reminder"}), 403

    data = _get_json_dict() or {}
    if "status" in data:
        new_status = str(data.get("status") or "").strip().lower()
        if new_status not in ("pending", "done", "dismissed"):
            return jsonify({"success": False, "message": "Invalid reminder status"}), 400
        reminder.status = new_status
        reminder.completed_at = datetime.now(timezone.utc) if new_status == "done" else None

    if "note" in data:
        note = data.get("note")
        reminder.note = note.strip()[:300] or None if isinstance(note, str) else None

    db.session.commit()
    return jsonify({"success": True, "reminder": reminder.to_dict()}), 200


@conversations_bp.route("/reminders/<int:reminder_id>", methods=["DELETE"])
@jwt_required()
def delete_my_reminder(reminder_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    reminder = db.session.get(MessageReminder, reminder_id)
    if not reminder:
        return jsonify({"success": False, "message": "Reminder not found"}), 404
    if reminder.user_id != current_user_id:
        return jsonify({"success": False, "message": "Not authorized to delete this reminder"}), 403

    db.session.delete(reminder)
    db.session.commit()
    return jsonify({"success": True, "message": "Reminder deleted"}), 200


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/private-reply",
    methods=["POST"],
)
@jwt_required()
def private_reply_to_message(conversation_id, message_id):
    """Open or reuse an authorized 1:1 personal conversation with a message's sender."""
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    source, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    if source.sender_id == current_user_id:
        return jsonify({
            "success": False,
            "message": "You cannot start a private reply with yourself",
        }), 400

    receiver = db.session.get(User, source.sender_id)
    if not receiver or not receiver.is_active:
        return jsonify({"success": False, "message": "Sender account is unavailable"}), 404

    existing_conv = (
        db.session.query(Conversation)
        .join(ConversationMember)
        .filter(
            Conversation.conversation_type == "personal",
            Conversation.workspace_id.is_(None),
            ConversationMember.user_id.in_([current_user_id, source.sender_id]),
        )
        .group_by(Conversation.id)
        .having(db.func.count(db.distinct(ConversationMember.user_id)) == 2)
        .first()
    )

    created = False
    if existing_conv:
        dm_conv = existing_conv
    else:
        dm_conv = Conversation(conversation_type="personal", created_by=current_user_id)
        db.session.add(dm_conv)
        db.session.flush()
        db.session.add_all([
            ConversationMember(conversation_id=dm_conv.id, user_id=current_user_id, role="member"),
            ConversationMember(conversation_id=dm_conv.id, user_id=source.sender_id, role="member"),
        ])
        db.session.commit()
        created = True

    try:
        snippet = resolve_message_content(source)[:240]
    except (EncryptionError, DecryptionError, KeyManagementError):
        snippet = ""

    return jsonify({
        "success": True,
        "created": created,
        "conversation_id": dm_conv.id,
        "recipient": {
            "id": receiver.id,
            "full_name": receiver.full_name,
            "email": receiver.email,
            "profile_picture": receiver.profile_picture,
        },
        "source_message": {
            "id": source.id,
            "conversation_id": source.conversation_id,
            "sender_id": source.sender_id,
            "sender_name": receiver.full_name,
            "snippet": snippet,
            "created_at": source.created_at.isoformat() if source.created_at else None,
        },
    }), (201 if created else 200)


@conversations_bp.route(
    "/<int:conversation_id>/messages/<int:message_id>/activity",
    methods=["GET"],
)
@jwt_required()
def get_message_activity(conversation_id, message_id):
    """Return authorized activity metadata for a message without leaking private user state."""
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    message, err, status = _get_accessible_message(
        conversation_id, message_id, current_user_id
    )
    if err:
        return jsonify({"success": False, "message": err}), status

    delivered_to = []
    read_by = []
    for receipt in message.receipts:
        if receipt.user_id == message.sender_id:
            continue
        if receipt.delivered_at is not None:
            delivered_to.append({
                "user_id": receipt.user_id,
                "full_name": receipt.user.full_name if receipt.user else None,
                "delivered_at": receipt.delivered_at.isoformat(),
            })
        if receipt.read_at is not None:
            read_by.append({
                "user_id": receipt.user_id,
                "full_name": receipt.user.full_name if receipt.user else None,
                "read_at": receipt.read_at.isoformat(),
            })

    reactions_summary = {}
    for reaction in message.reactions:
        bucket = reactions_summary.setdefault(reaction.emoji, {"emoji": reaction.emoji, "count": 0})
        bucket["count"] += 1

    # Only include the authenticated caller's OWN reminder & saved status.
    my_saved = SavedMessage.query.filter_by(
        message_id=message.id, user_id=current_user_id
    ).first() is not None
    my_reminders = [
        r.to_dict()
        for r in MessageReminder.query.filter_by(
            message_id=message.id, user_id=current_user_id
        ).order_by(MessageReminder.remind_at.asc()).all()
    ]

    forward_count = Message.query.filter_by(forwarded_from_message_id=message.id).count()

    return jsonify({
        "success": True,
        "activity": {
            "conversation_id": conversation_id,
            "message_id": message.id,
            "sender_id": message.sender_id,
            "sender_name": message.sender.full_name if message.sender else None,
            "message_type": message.message_type,
            "created_at": message.created_at.isoformat() if message.created_at else None,
            "updated_at": message.updated_at.isoformat() if message.updated_at else None,
            "is_edited": message.updated_at is not None,
            "is_pinned": bool(message.is_pinned),
            "pinned_by": message.pinned_by,
            "pinned_at": message.pinned_at.isoformat() if message.pinned_at else None,
            "is_forwarded": message.forwarded_from_message_id is not None,
            "forward_count": forward_count,
            "reply_to_message_id": message.reply_to_message_id,
            "delivered_to": delivered_to,
            "read_by": read_by,
            "reaction_count": len(message.reactions),
            "reactions_summary": list(reactions_summary.values()),
            "is_saved_by_me": my_saved,
            "my_reminders": my_reminders,
        },
    }), 200


# ==========================================
# BATCH 2: USER-SPECIFIC CLEAR CHAT
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/clear",
    methods=["POST"],
)
@jwt_required()
def clear_conversation_for_me(conversation_id):
    """Hide all current messages in a conversation strictly for the authenticated user.

    Reuses MessageHidden so encrypted message records, receipts, other participants'
    history, and conversation/group membership remain completely intact.
    """
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    _conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status

    already_hidden_ids = {
        row[0]
        for row in (
            db.session.query(MessageHidden.message_id)
            .join(Message, Message.id == MessageHidden.message_id)
            .filter(
                Message.conversation_id == conversation_id,
                MessageHidden.user_id == current_user_id,
            )
            .all()
        )
    }

    msg_ids = [
        row[0]
        for row in db.session.query(Message.id)
        .filter(Message.conversation_id == conversation_id)
        .all()
    ]
    to_hide = [mid for mid in msg_ids if mid not in already_hidden_ids]

    if to_hide:
        try:
            db.session.add_all(
                [MessageHidden(message_id=mid, user_id=current_user_id) for mid in to_hide]
            )
            db.session.commit()
        except Exception:
            db.session.rollback()
            return jsonify({"success": False, "message": "Failed to clear chat"}), 500

    # Emit ONLY to the caller's own sessions; never to other conversation members.
    socketio.emit(
        "conversation_cleared",
        {"conversation_id": conversation_id, "cleared_count": len(to_hide)},
        to=user_room_name(current_user_id),
    )

    return jsonify({
        "success": True,
        "message": "Chat cleared for you",
        "data": {
            "conversation_id": conversation_id,
            "cleared_count": len(to_hide),
        },
    }), 200


@conversations_bp.route(
    "/<int:conversation_id>/messages/search",
    methods=["GET"],
)
@jwt_required()
def search_conversation_messages(conversation_id):
    """Search decrypted messages strictly within an authorized conversation.

    Respects per-user MessageHidden visibility (Delete for Me / Clear Chat)
    and never exposes messages from other conversations.
    """
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    _conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status

    query_text = (request.args.get("q") or "").strip()
    if not query_text:
        return jsonify({
            "success": True,
            "conversation_id": conversation_id,
            "query": "",
            "total": 0,
            "results": [],
        }), 200

    needle = query_text.lower()
    hidden_subq = (
        db.session.query(MessageHidden.message_id)
        .filter(MessageHidden.user_id == current_user_id)
        .subquery()
    )

    now_utc = datetime.now(timezone.utc)
    candidates = (
        Message.query
        .options(selectinload(Message.sender))
        .filter(
            Message.conversation_id == conversation_id,
            ~Message.id.in_(db.select(hidden_subq.c.message_id)),
            db.or_(Message.expires_at.is_(None), Message.expires_at > now_utc),
        )
        .order_by(Message.created_at.asc(), Message.id.asc())
        .all()
    )

    matches = []
    for msg in candidates:
        try:
            content = resolve_message_content(msg)
        except (EncryptionError, DecryptionError, KeyManagementError):
            continue
        haystack = (content or "").lower()
        attach_name = (msg.attachment_original_name or "").lower()
        if needle in haystack or (attach_name and needle in attach_name):
            matches.append({
                "id": msg.id,
                "conversation_id": msg.conversation_id,
                "sender_id": msg.sender_id,
                "sender_name": msg.sender.full_name if msg.sender else None,
                "content": content or msg.attachment_original_name or "",
                "message_type": msg.message_type,
                "created_at": msg.created_at.isoformat() if msg.created_at else None,
            })

    return jsonify({
        "success": True,
        "conversation_id": conversation_id,
        "query": query_text,
        "total": len(matches),
        "results": matches,
    }), 200


@conversations_bp.route(
    "/<int:conversation_id>/messages/pinned",
    methods=["GET"],
)
@jwt_required()
def get_pinned_messages(conversation_id):
    """Return all pinned messages visible to the authenticated member in a conversation.

    Reuses the existing Message.is_pinned column and serialize_message() without
    introducing duplicate tables or pin APIs.
    """
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    _conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status

    hidden_subq = (
        db.session.query(MessageHidden.message_id)
        .filter(MessageHidden.user_id == current_user_id)
        .subquery()
    )

    now_utc = datetime.now(timezone.utc)
    pinned_rows = (
        Message.query
        .options(
            selectinload(Message.sender),
            selectinload(Message.conversation),
            selectinload(Message.pinned_by_user),
        )
        .filter(
            Message.conversation_id == conversation_id,
            Message.is_pinned.is_(True),
            ~Message.id.in_(db.select(hidden_subq.c.message_id)),
            db.or_(Message.expires_at.is_(None), Message.expires_at > now_utc),
        )
        .order_by(func.coalesce(Message.pinned_at, Message.created_at).desc(), Message.id.desc())
        .all()
    )

    items = []
    for msg in pinned_rows:
        try:
            items.append(
                serialize_message(
                    msg,
                    include_sender_name=True,
                    current_user_id=current_user_id,
                )
            )
        except (EncryptionError, DecryptionError, KeyManagementError):
            continue

    return jsonify({
        "success": True,
        "conversation_id": conversation_id,
        "total": len(items),
        "pinned_messages": items,
    }), 200


# ==========================================
# CONVERSATION SETTINGS (MUTE & DISAPPEARING)
# ==========================================

ALLOWED_DISAPPEARING_SECONDS = {0, 86400, 604800, 7776000}


@conversations_bp.route(
    "/<int:conversation_id>/settings",
    methods=["GET", "PATCH"],
)
@jwt_required()
def conversation_settings_route(conversation_id):
    """Read or update per-user notification mute and disappearing messages TTL."""
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status

    if request.method == "GET":
        return jsonify({
            "success": True,
            "settings": {
                "conversation_id": conversation_id,
                "is_muted": bool(membership.is_muted),
                "disappearing_seconds": conversation.disappearing_seconds or 0,
                "can_edit_disappearing": (
                    conversation.conversation_type == "personal"
                    or membership.role == "admin"
                ),
            },
        }), 200

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    changed_disappearing = False
    if "is_muted" in data:
        if not isinstance(data["is_muted"], bool):
            return jsonify({"success": False, "message": "is_muted must be a boolean"}), 400
        membership.is_muted = data["is_muted"]

    if "disappearing_seconds" in data:
        if conversation.conversation_type == "group" and membership.role != "admin":
            return jsonify({
                "success": False,
                "message": "Only group admins can change disappearing messages",
            }), 403
        raw_ttl = data["disappearing_seconds"]
        if isinstance(raw_ttl, bool) or not isinstance(raw_ttl, int):
            return jsonify({
                "success": False,
                "message": "disappearing_seconds must be an integer",
            }), 400
        if raw_ttl not in ALLOWED_DISAPPEARING_SECONDS:
            return jsonify({
                "success": False,
                "message": "Unsupported duration. Choose Off (0), 24h (86400), 7d (604800), or 90d (7776000).",
            }), 400
        conversation.disappearing_seconds = None if raw_ttl == 0 else raw_ttl
        changed_disappearing = True

    db.session.commit()

    if changed_disappearing:
        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "conversation_settings_updated",
            {
                "conversation_id": conversation_id,
                "disappearing_seconds": conversation.disappearing_seconds or 0,
                "updated_by": current_user_id,
            },
        )

    return jsonify({
        "success": True,
        "message": "Conversation settings updated",
        "settings": {
            "conversation_id": conversation_id,
            "is_muted": bool(membership.is_muted),
            "disappearing_seconds": conversation.disappearing_seconds or 0,
            "can_edit_disappearing": (
                conversation.conversation_type == "personal"
                or membership.role == "admin"
            ),
        },
    }), 200


# ==========================================
# ARCHIVE / UNARCHIVE CONVERSATION
# ==========================================

def _set_conversation_archive_state(conversation_id, current_user_id, archive_flag):
    _conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status

    membership.is_archived = bool(archive_flag)
    membership.archived_at = datetime.now(timezone.utc) if archive_flag else None
    from routes.archive_vault import record_archive_event
    record_archive_event(
        current_user_id,
        conversation_id,
        "archived" if archive_flag else "restored",
        "Moved to Archive Vault" if archive_flag else "Restored to inbox",
    )
    db.session.commit()

    payload = {
        "conversation_id": conversation_id,
        "is_archived": bool(membership.is_archived),
        "archived_at": membership.archived_at.isoformat() if membership.archived_at else None,
    }
    try:
        socketio.emit(
            "conversation_archive_updated",
            payload,
            room=user_room_name(current_user_id),
        )
    except Exception:
        pass

    return jsonify({
        "success": True,
        "message": "Conversation archived" if archive_flag else "Conversation unarchived",
        **payload,
    }), 200


@conversations_bp.route("/<int:conversation_id>/archive", methods=["PATCH", "PUT"])
@jwt_required()
def update_conversation_archive(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("is_archived"), bool):
        return jsonify({"success": False, "message": "is_archived boolean is required"}), 400
    return _set_conversation_archive_state(conversation_id, current_user_id, data["is_archived"])


@conversations_bp.route("/<int:conversation_id>/archive", methods=["POST"])
@jwt_required()
def archive_conversation(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    return _set_conversation_archive_state(conversation_id, current_user_id, True)


@conversations_bp.route("/<int:conversation_id>/unarchive", methods=["POST"])
@jwt_required()
def unarchive_conversation(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    return _set_conversation_archive_state(conversation_id, current_user_id, False)


# ---------------------------------------------------------------------------
# Per-user, per-conversation Chat Background Preferences
# ---------------------------------------------------------------------------
MAX_CHAT_BG_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB
ALLOWED_CHAT_BG_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
ALLOWED_CHAT_BG_MIMES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
}
ALLOWED_CHAT_BG_MODES = {"default", "preset", "custom"}
ALLOWED_CHAT_BG_FITS = {"cover", "contain"}
ALLOWED_CHAT_BG_OVERLAYS = {"dark", "light", "none"}


def _chat_bg_upload_dir():
    folder = _private_chat_upload_dir() / "backgrounds"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _default_chat_bg_pref():
    return {
        "mode": "default",
        "preset_id": "",
        "image_url": "",
        "opacity": 0.35,
        "fit": "cover",
        "overlay": "dark",
        "updated_at": None,
    }


def _parse_chat_bg_pref(raw_json):
    base = _default_chat_bg_pref()
    if not raw_json:
        return base, None
    try:
        parsed = json.loads(raw_json)
    except Exception:
        return base, None
    if not isinstance(parsed, dict):
        return base, None

    mode = str(parsed.get("mode") or "default").lower()
    if mode not in ALLOWED_CHAT_BG_MODES:
        mode = "default"

    fit = str(parsed.get("fit") or "cover").lower()
    if fit not in ALLOWED_CHAT_BG_FITS:
        fit = "cover"

    overlay = str(parsed.get("overlay") or "dark").lower()
    if overlay not in ALLOWED_CHAT_BG_OVERLAYS:
        overlay = "dark"

    try:
        opacity = float(parsed.get("opacity", 0.35))
    except (TypeError, ValueError):
        opacity = 0.35
    opacity = max(0.05, min(1.0, round(opacity, 2)))

    preset_id = str(parsed.get("preset_id") or "").strip()[:64]
    stored_filename = str(parsed.get("stored_filename") or "").strip()
    if stored_filename:
        stored_filename = os.path.basename(stored_filename)

    if mode == "preset" and not preset_id:
        mode = "default"
    if mode == "custom" and not stored_filename:
        mode = "default"

    pref = {
        "mode": mode,
        "preset_id": preset_id if mode == "preset" else "",
        "image_url": str(parsed.get("image_url") or "") if mode == "custom" else "",
        "opacity": opacity,
        "fit": fit,
        "overlay": overlay,
        "updated_at": parsed.get("updated_at"),
    }
    return pref, stored_filename if stored_filename else None


def _remove_chat_bg_file(stored_filename):
    if not stored_filename:
        return
    safe_name = os.path.basename(stored_filename)
    if not safe_name:
        return
    try:
        get_background_storage(current_app).delete(safe_name)
    except Exception:
        pass


@conversations_bp.route("/<int:conversation_id>/background", methods=["GET"])
@jwt_required()
def get_conversation_background(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return access_err, access_status

    pref, stored_filename = _parse_chat_bg_pref(membership.chat_background_json)
    if pref["mode"] == "custom" and stored_filename:
        if not get_background_storage(current_app).exists(stored_filename):
            pref = _default_chat_bg_pref()
        else:
            version = pref.get("updated_at") or "1"
            pref["image_url"] = f"/conversations/{conversation_id}/background/image?v={urllib.parse.quote(str(version))}"

    return jsonify({"success": True, "conversation_id": conversation_id, "background": pref}), 200


@conversations_bp.route("/<int:conversation_id>/background", methods=["PUT", "PATCH"])
@jwt_required()
def update_conversation_background(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return access_err, access_status

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid JSON body."}), 400

    existing_pref, existing_filename = _parse_chat_bg_pref(membership.chat_background_json)
    mode = str(data.get("mode", existing_pref["mode"])).lower()
    if mode not in ALLOWED_CHAT_BG_MODES:
        return jsonify({"success": False, "message": "Invalid background mode."}), 400

    fit = str(data.get("fit", existing_pref["fit"])).lower()
    if fit not in ALLOWED_CHAT_BG_FITS:
        fit = "cover"

    overlay = str(data.get("overlay", existing_pref["overlay"])).lower()
    if overlay not in ALLOWED_CHAT_BG_OVERLAYS:
        overlay = "dark"

    try:
        opacity = float(data.get("opacity", existing_pref["opacity"]))
    except (TypeError, ValueError):
        opacity = existing_pref["opacity"]
    opacity = max(0.05, min(1.0, round(opacity, 2)))

    now_iso = datetime.now(timezone.utc).isoformat()
    stored_filename = existing_filename
    preset_id = str(data.get("preset_id", existing_pref.get("preset_id", "")) or "").strip()[:64]
    image_url = ""

    if mode == "default":
        _remove_chat_bg_file(existing_filename)
        stored_filename = None
        preset_id = ""
        membership.chat_background_json = None
        db.session.commit()
        return jsonify({
            "success": True,
            "message": "Chat background reset to default.",
            "conversation_id": conversation_id,
            "background": _default_chat_bg_pref(),
        }), 200

    if mode == "preset":
        if not preset_id:
            return jsonify({"success": False, "message": "preset_id is required for preset backgrounds."}), 400
        _remove_chat_bg_file(existing_filename)
        stored_filename = None
    elif mode == "custom":
        if not stored_filename or not get_background_storage(current_app).exists(stored_filename):
            return jsonify({"success": False, "message": "No custom background image uploaded for this conversation."}), 400
        preset_id = ""
        image_url = f"/conversations/{conversation_id}/background/image?v={urllib.parse.quote(now_iso)}"

    record = {
        "mode": mode,
        "preset_id": preset_id if mode == "preset" else "",
        "stored_filename": stored_filename if mode == "custom" else None,
        "opacity": opacity,
        "fit": fit,
        "overlay": overlay,
        "updated_at": now_iso,
    }
    membership.chat_background_json = json.dumps(record)
    db.session.commit()

    response_pref = {
        "mode": record["mode"],
        "preset_id": record["preset_id"],
        "image_url": image_url,
        "opacity": record["opacity"],
        "fit": record["fit"],
        "overlay": record["overlay"],
        "updated_at": record["updated_at"],
    }
    return jsonify({
        "success": True,
        "message": "Chat background updated.",
        "conversation_id": conversation_id,
        "background": response_pref,
    }), 200


@conversations_bp.route("/<int:conversation_id>/background/upload", methods=["POST"])
@jwt_required()
def upload_conversation_background(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return access_err, access_status

    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return jsonify({"success": False, "message": "Please select an image file to upload."}), 400

    safe_original = secure_filename(uploaded.filename)
    ext = Path(safe_original).suffix.lower().lstrip(".")
    mime = (uploaded.mimetype or "").split(";")[0].strip().lower()
    if ext not in ALLOWED_CHAT_BG_EXTENSIONS or mime not in ALLOWED_CHAT_BG_MIMES:
        return jsonify({"success": False, "message": "Only JPG, PNG, and WebP images are allowed."}), 400

    payload = uploaded.read(MAX_CHAT_BG_UPLOAD_BYTES + 1)
    if not payload:
        return jsonify({"success": False, "message": "Uploaded image is empty."}), 400
    if len(payload) > MAX_CHAT_BG_UPLOAD_BYTES:
        return jsonify({"success": False, "message": "Background image must be 5 MB or smaller."}), 400
    if not _has_valid_file_signature(payload, ext):
        return jsonify({"success": False, "message": "Invalid image file content."}), 400

    existing_pref, existing_filename = _parse_chat_bg_pref(membership.chat_background_json)
    fit = str(request.form.get("fit", existing_pref["fit"])).lower()
    if fit not in ALLOWED_CHAT_BG_FITS:
        fit = "cover"
    overlay = str(request.form.get("overlay", existing_pref["overlay"])).lower()
    if overlay not in ALLOWED_CHAT_BG_OVERLAYS:
        overlay = "dark"
    try:
        opacity = float(request.form.get("opacity", existing_pref["opacity"]))
    except (TypeError, ValueError):
        opacity = existing_pref["opacity"]
    opacity = max(0.05, min(1.0, round(opacity, 2)))

    normalized_ext = "jpg" if ext == "jpeg" else ext
    new_filename = f"u{current_user_id}_c{conversation_id}_{uuid4().hex}.{normalized_ext}"
    bg_storage = get_background_storage(current_app)
    bg_mime = mime if mime in ALLOWED_CHAT_BG_MIMES else (mimetypes.guess_type(new_filename)[0] or "image/jpeg")
    bg_storage.put_bytes(new_filename, payload, content_type=bg_mime)

    if existing_filename and existing_filename != new_filename:
        _remove_chat_bg_file(existing_filename)

    now_iso = datetime.now(timezone.utc).isoformat()
    record = {
        "mode": "custom",
        "preset_id": "",
        "stored_filename": new_filename,
        "opacity": opacity,
        "fit": fit,
        "overlay": overlay,
        "updated_at": now_iso,
    }
    membership.chat_background_json = json.dumps(record)
    db.session.commit()

    image_url = f"/conversations/{conversation_id}/background/image?v={urllib.parse.quote(now_iso)}"
    return jsonify({
        "success": True,
        "message": "Custom chat background uploaded.",
        "conversation_id": conversation_id,
        "background": {
            "mode": "custom",
            "preset_id": "",
            "image_url": image_url,
            "opacity": opacity,
            "fit": fit,
            "overlay": overlay,
            "updated_at": now_iso,
        },
    }), 200


@conversations_bp.route("/<int:conversation_id>/background/image", methods=["GET"])
@jwt_required()
def get_conversation_background_image(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return access_err, access_status

    pref, stored_filename = _parse_chat_bg_pref(membership.chat_background_json)
    if pref["mode"] != "custom" or not stored_filename:
        return jsonify({"success": False, "message": "No custom background image set."}), 404

    raw_bytes = get_background_storage(current_app).get_bytes(stored_filename)
    if raw_bytes is None:
        return jsonify({"success": False, "message": "Background image file not found."}), 404

    mime, _ = mimetypes.guess_type(stored_filename)
    return send_file(bytes_to_stream(raw_bytes), mimetype=mime or "image/jpeg", max_age=0)


@conversations_bp.route("/<int:conversation_id>/background", methods=["DELETE"])
@jwt_required()
def delete_conversation_background(conversation_id):
    current_user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    _conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return access_err, access_status

    _pref, existing_filename = _parse_chat_bg_pref(membership.chat_background_json)
    _remove_chat_bg_file(existing_filename)
    membership.chat_background_json = None
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Chat background removed.",
        "conversation_id": conversation_id,
        "background": _default_chat_bg_pref(),
    }), 200
