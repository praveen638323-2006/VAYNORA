from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy import func
from sqlalchemy.orm import selectinload

from extensions import db, socketio
from models import Conversation, ConversationMember, User, Message, MessageReceipt
from services.messaging_service import (
    broadcast_to_conversation_members,
    compute_unread_count,
    create_message as create_persisted_message,
    delete_message_record,
    mark_conversation_read,
    serialize_message,
    update_message as update_persisted_message,
    user_room_name,
)
from services.presence_service import get_online_user_ids, is_user_online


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

    conversations = (
        db.session.query(Conversation)
        .join(
            ConversationMember,
            Conversation.id == ConversationMember.conversation_id
        )
        .options(
            selectinload(Conversation.members).selectinload(ConversationMember.user)
        )
        .filter(
            ConversationMember.user_id == current_user_id
        )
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
                selectinload(Message.receipts).selectinload(MessageReceipt.user),
            )
            .filter(Message.id.in_(db.select(latest_msg_ids_subq.c.max_id)))
            .all()
        )
        for msg in latest_messages:
            last_messages_by_conv[msg.conversation_id] = serialize_message(
                msg,
                include_sender_name=True,
            )

    result = []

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
                    "is_online": is_user_online(user.id),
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

        result.append({
            "conversation_id": conversation.id,
            "conversation_type": conversation.conversation_type,
            "name": conversation.name,
            "created_at": conversation.created_at.isoformat(),
            "last_message_at": last_activity,
            "last_message": last_msg,
            "unread_count": unread_count,
            "participants": participants,
        })

    return jsonify({
        "success": True,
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

    msg_data, already_existed, err_msg, status_code = create_persisted_message(
        conversation_id=conversation_id,
        sender_id=current_user_id,
        content=data.get("content"),
        client_message_id=data.get("client_message_id"),
        online_user_ids=get_online_user_ids(),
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

    conversation = db.session.get(
        Conversation,
        conversation_id
    )

    if not conversation:
        return jsonify({
            "success": False,
            "message": "Conversation not found"
        }), 404

    # Check membership
    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=current_user_id
    ).first()

    if not membership:
        return jsonify({
            "success": False,
            "message": "You are not a member of this conversation"
        }), 403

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

    query = (
        Message.query
        .options(
            selectinload(Message.sender),
            selectinload(Message.receipts).selectinload(MessageReceipt.user),
        )
        .filter(Message.conversation_id == conversation_id)
    )
    if after_id is not None:
        query = query.filter(Message.id > after_id)

    messages = (
        query
        .order_by(
            Message.created_at.asc(),
            Message.id.asc()
        )
        .all()
    )

    message_list = [
        _serialize_message(message, include_sender_name=True)
        for message in messages
    ]

    return jsonify({
        "success": True,
        "conversation_id": conversation_id,
        "total_messages": len(message_list),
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
