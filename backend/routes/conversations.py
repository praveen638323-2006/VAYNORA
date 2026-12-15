from datetime import datetime, timezone

from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity

from extensions import db
from models import Conversation, ConversationMember, User, Message


conversations_bp = Blueprint(
    "conversations",
    __name__,
    url_prefix="/api/conversations"
)


# ==========================================
# CREATE PERSONAL CONVERSATION
# ==========================================

@conversations_bp.route("/personal", methods=["POST"])
@jwt_required()
def create_personal_conversation():

    current_user_id = int(get_jwt_identity())

    data = request.get_json() or {}
    receiver_id = data.get("receiver_id")

    if not receiver_id:
        return jsonify({
            "success": False,
            "message": "receiver_id is required"
        }), 400

    try:
        receiver_id = int(receiver_id)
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

    # Check existing personal conversation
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

    current_user_id = int(get_jwt_identity())

    conversations = (
        db.session.query(Conversation)
        .join(
            ConversationMember,
            Conversation.id == ConversationMember.conversation_id
        )
        .filter(
            ConversationMember.user_id == current_user_id
        )
        .order_by(Conversation.created_at.desc())
        .all()
    )

    result = []

    for conversation in conversations:

        members = (
            db.session.query(ConversationMember)
            .filter_by(
                conversation_id=conversation.id
            )
            .all()
        )

        participants = []

        for member in members:

            user = db.session.get(User, member.user_id)

            if user:
                participants.append({
                    "id": user.id,
                    "full_name": user.full_name,
                    "email": user.email,
                    "profile_picture": user.profile_picture
                })

        result.append({
            "conversation_id": conversation.id,
            "conversation_type": conversation.conversation_type,
            "name": conversation.name,
            "created_at": conversation.created_at.isoformat(),
            "participants": participants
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

    current_user_id = int(get_jwt_identity())

    data = request.get_json() or {}
    content = data.get("content")

    # Validate message content
    if not isinstance(content, str) or not content.strip():
        return jsonify({
            "success": False,
            "message": "Message content cannot be empty"
        }), 400

    content = content.strip()

    # Check conversation exists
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

    try:
        message = Message(
            conversation_id=conversation_id,
            sender_id=current_user_id,
            content=content,
            message_type="text"
        )

        db.session.add(message)
        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Message sent successfully",
            "data": {
                "id": message.id,
                "conversation_id": message.conversation_id,
                "sender_id": message.sender_id,
                "content": message.content,
                "message_type": message.message_type,
                "created_at": message.created_at.isoformat()
            }
        }), 201

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Failed to send message"
        }), 500


# ==========================================
# GET MESSAGE HISTORY
# ==========================================

@conversations_bp.route(
    "/<int:conversation_id>/messages",
    methods=["GET"]
)
@jwt_required()
def get_messages(conversation_id):

    current_user_id = int(get_jwt_identity())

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

    messages = (
        Message.query
        .filter_by(conversation_id=conversation_id)
        .order_by(
            Message.created_at.asc(),
            Message.id.asc()
        )
        .all()
    )

    message_list = []

    for message in messages:

        sender = db.session.get(
            User,
            message.sender_id
        )

        message_list.append({
            "id": message.id,
            "conversation_id": message.conversation_id,
            "sender_id": message.sender_id,
            "sender_name": sender.full_name if sender else None,
            "content": message.content,
            "message_type": message.message_type,
            "created_at": message.created_at.isoformat()
        })

    return jsonify({
        "success": True,
        "conversation_id": conversation_id,
        "total_messages": len(message_list),
        "messages": message_list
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

    current_user_id = int(get_jwt_identity())

    data = request.get_json() or {}
    content = data.get("content")

    if not isinstance(content, str) or not content.strip():
        return jsonify({
            "success": False,
            "message": "Message content cannot be empty"
        }), 400

    message = Message.query.filter_by(
        id=message_id,
        conversation_id=conversation_id
    ).first()

    if not message:
        return jsonify({
            "success": False,
            "message": "Message not found"
        }), 404

    if message.sender_id != current_user_id:
        return jsonify({
            "success": False,
            "message": "You can only edit your own messages"
        }), 403

    message.content = content.strip()
    message.updated_at = datetime.now(timezone.utc)

    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Message updated successfully",
        "data": {
            "id": message.id,
            "content": message.content,
            "updated_at": message.updated_at.isoformat()
        }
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

    current_user_id = int(get_jwt_identity())

    message = Message.query.filter_by(
        id=message_id,
        conversation_id=conversation_id
    ).first()

    if not message:
        return jsonify({
            "success": False,
            "message": "Message not found"
        }), 404

    if message.sender_id != current_user_id:
        return jsonify({
            "success": False,
            "message": "You can only delete your own messages"
        }), 403

    db.session.delete(message)
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Message deleted successfully"
    }), 200


# SEARCH CONTACTS

@conversations_bp.route("/contacts", methods=["GET"])
@jwt_required()
def search_contacts():

    current_user_id = int(get_jwt_identity())

    search_query = request.args.get("q", "").strip()

    query = User.query.filter(
        User.id != current_user_id,
        User.is_active == True
    )

    if search_query:
        query = query.filter(
            db.or_(
                User.full_name.ilike(f"%{search_query}%"),
                User.email.ilike(f"%{search_query}%")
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

    current_user_id = int(get_jwt_identity())
    data = request.get_json() or {}

    name = data.get("name", "").strip()
    member_ids = data.get("member_ids", [])

    # Validate group name
    if not name:
        return jsonify({
            "success": False,
            "message": "Group name is required"
        }), 400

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
        member_ids = list(set(int(uid) for uid in member_ids))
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

    current_user_id = int(get_jwt_identity())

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

    members = ConversationMember.query.filter_by(
        conversation_id=conversation_id
    ).all()

    result = []

    for member in members:
        user = db.session.get(User, member.user_id)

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

    current_user_id = int(get_jwt_identity())
    data = request.get_json() or {}

    member_ids = data.get("member_ids", [])

    if not isinstance(member_ids, list) or not member_ids:
        return jsonify({
            "success": False,
            "message": "Select at least one member"
        }), 400

    try:
        member_ids = list(set(int(uid) for uid in member_ids))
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

    current_user_id = int(get_jwt_identity())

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