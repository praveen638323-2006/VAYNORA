from datetime import datetime, timezone

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from extensions import db
from models import Conversation, ConversationMember, Message, MessageReceipt, User

MAX_MESSAGE_LENGTH = 10000
MAX_CLIENT_MESSAGE_ID_LENGTH = 64


def user_room_name(user_id):
    return f"user:{user_id}"


def conversation_room_name(conversation_id):
    return f"conversation:{conversation_id}"


def serialize_message(message, include_sender_name=False):
    receipts = getattr(message, "receipts", None) or []
    delivered_to = []
    read_by = []

    for receipt in receipts:
        if receipt.user_id == message.sender_id:
            continue
        if receipt.delivered_at is not None:
            delivered_to.append({
                "user_id": receipt.user_id,
                "delivered_at": receipt.delivered_at.isoformat(),
            })
        if receipt.read_at is not None:
            read_by.append({
                "user_id": receipt.user_id,
                "full_name": receipt.user.full_name if getattr(receipt, "user", None) else None,
                "read_at": receipt.read_at.isoformat(),
            })

    if read_by:
        delivery_status = "read"
    elif delivered_to:
        delivery_status = "delivered"
    else:
        delivery_status = "sent"

    payload = {
        "id": message.id,
        "conversation_id": message.conversation_id,
        "sender_id": message.sender_id,
        "content": message.content,
        "message_type": message.message_type,
        "client_message_id": message.client_message_id,
        "created_at": message.created_at.isoformat(),
        "updated_at": message.updated_at.isoformat() if message.updated_at else None,
        "delivery_status": delivery_status,
        "delivered_to": delivered_to,
        "read_by": read_by,
    }
    if include_sender_name:
        payload["sender_name"] = message.sender.full_name if message.sender else None
    return payload


def _validate_content(content):
    if not isinstance(content, str) or not content.strip():
        return None, ("Message content cannot be empty", 400)
    cleaned = content.strip()
    if len(cleaned) > MAX_MESSAGE_LENGTH:
        return None, (f"Message cannot exceed {MAX_MESSAGE_LENGTH} characters", 400)
    return cleaned, None


def _normalize_client_message_id(raw_id):
    if raw_id is None:
        return None, None
    if not isinstance(raw_id, str):
        return None, ("Invalid client_message_id", 400)
    cleaned = raw_id.strip()
    if not cleaned:
        return None, None
    if len(cleaned) > MAX_CLIENT_MESSAGE_ID_LENGTH:
        return None, (f"client_message_id cannot exceed {MAX_CLIENT_MESSAGE_ID_LENGTH} characters", 400)
    return cleaned, None


def get_conversation_member_ids(conversation_id):
    rows = (
        db.session.query(ConversationMember.user_id)
        .filter(ConversationMember.conversation_id == conversation_id)
        .all()
    )
    return [row[0] for row in rows]


def broadcast_to_conversation_members(socketio, conversation_id, event, payload, exclude_user_id=None):
    """Emit an event only to active sessions of authorized conversation members."""
    member_ids = get_conversation_member_ids(conversation_id)
    for member_id in member_ids:
        if exclude_user_id is not None and member_id == exclude_user_id:
            continue
        socketio.emit(event, payload, to=user_room_name(member_id))


def create_message(
    conversation_id,
    sender_id,
    content,
    client_message_id=None,
    online_user_ids=None,
):
    cleaned_content, content_err = _validate_content(content)
    if content_err:
        return None, False, content_err[0], content_err[1]

    cleaned_client_id, cid_err = _normalize_client_message_id(client_message_id)
    if cid_err:
        return None, False, cid_err[0], cid_err[1]

    sender = db.session.get(User, sender_id)
    if not sender or not sender.is_active:
        return None, False, "User account is unavailable or inactive", 403

    conversation = db.session.get(Conversation, conversation_id)
    if not conversation:
        return None, False, "Conversation not found", 404

    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=sender_id,
    ).first()
    if not membership:
        return None, False, "You are not a member of this conversation", 403

    if cleaned_client_id:
        existing = (
            Message.query.options(
                selectinload(Message.sender),
                selectinload(Message.receipts).selectinload(MessageReceipt.user),
            )
            .filter_by(
                conversation_id=conversation_id,
                sender_id=sender_id,
                client_message_id=cleaned_client_id,
            )
            .first()
        )
        if existing:
            return serialize_message(existing, include_sender_name=True), True, None, 200

    now = datetime.now(timezone.utc)
    message = Message(
        conversation_id=conversation_id,
        sender_id=sender_id,
        content=cleaned_content,
        message_type="text",
        client_message_id=cleaned_client_id,
        created_at=now,
    )

    try:
        db.session.add(message)
        db.session.flush()

        conversation.last_message_at = message.created_at

        online_set = set(online_user_ids or ())
        member_ids = get_conversation_member_ids(conversation_id)
        for member_id in member_ids:
            if member_id != sender_id and member_id in online_set:
                db.session.add(
                    MessageReceipt(
                        message_id=message.id,
                        user_id=member_id,
                        delivered_at=now,
                    )
                )

        db.session.commit()

        saved = (
            Message.query.options(
                selectinload(Message.sender),
                selectinload(Message.receipts).selectinload(MessageReceipt.user),
            )
            .filter_by(id=message.id)
            .first()
        )
        return serialize_message(saved, include_sender_name=True), False, None, 201
    except IntegrityError:
        db.session.rollback()
        if cleaned_client_id:
            existing = (
                Message.query.options(
                    selectinload(Message.sender),
                    selectinload(Message.receipts).selectinload(MessageReceipt.user),
                )
                .filter_by(
                    conversation_id=conversation_id,
                    sender_id=sender_id,
                    client_message_id=cleaned_client_id,
                )
                .first()
            )
            if existing:
                return serialize_message(existing, include_sender_name=True), True, None, 200
        return None, False, "Failed to send message", 500
    except Exception:
        db.session.rollback()
        return None, False, "Failed to send message", 500


def update_message(conversation_id, message_id, current_user_id, content):
    cleaned_content, content_err = _validate_content(content)
    if content_err:
        return None, content_err[0], content_err[1]

    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=current_user_id,
    ).first()
    if not membership:
        return None, "You are not a member of this conversation", 403

    message = (
        Message.query.options(
            selectinload(Message.sender),
            selectinload(Message.receipts).selectinload(MessageReceipt.user),
        )
        .filter_by(id=message_id, conversation_id=conversation_id)
        .first()
    )
    if not message:
        return None, "Message not found", 404

    if message.sender_id != current_user_id:
        return None, "You can only edit your own messages", 403

    try:
        message.content = cleaned_content
        message.updated_at = datetime.now(timezone.utc)
        db.session.commit()
        return serialize_message(message, include_sender_name=True), None, 200
    except Exception:
        db.session.rollback()
        return None, "Failed to update message", 500


def delete_message_record(conversation_id, message_id, current_user_id):
    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=current_user_id,
    ).first()
    if not membership:
        return None, "You are not a member of this conversation", 403

    message = Message.query.filter_by(
        id=message_id,
        conversation_id=conversation_id,
    ).first()
    if not message:
        return None, "Message not found", 404

    if message.sender_id != current_user_id:
        return None, "You can only delete your own messages", 403

    try:
        db.session.delete(message)
        db.session.commit()
        return {"id": message_id, "conversation_id": conversation_id}, None, 200
    except Exception:
        db.session.rollback()
        return None, "Failed to delete message", 500


def mark_messages_delivered_for_user(user_id):
    """
    When a user connects online, mark any undelivered messages in their
    conversations (sent by others) as delivered and return grouped notifications.
    """
    conv_ids = [
        row[0]
        for row in db.session.query(ConversationMember.conversation_id)
        .filter(ConversationMember.user_id == user_id)
        .all()
    ]
    if not conv_ids:
        return []

    messages = (
        Message.query.options(selectinload(Message.receipts))
        .filter(
            Message.conversation_id.in_(conv_ids),
            Message.sender_id != user_id,
        )
        .all()
    )

    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    grouped = {}
    changed = False

    for msg in messages:
        existing = next((r for r in msg.receipts if r.user_id == user_id), None)
        if existing and existing.delivered_at is not None:
            continue

        if existing:
            existing.delivered_at = now
        else:
            db.session.add(
                MessageReceipt(
                    message_id=msg.id,
                    user_id=user_id,
                    delivered_at=now,
                )
            )
        changed = True
        key = (msg.conversation_id, msg.sender_id)
        grouped.setdefault(key, []).append(msg.id)

    if not changed:
        return []

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return []

    return [
        {
            "conversation_id": conv_id,
            "sender_id": sender_id,
            "recipient_id": user_id,
            "message_ids": msg_ids,
            "delivered_at": now_iso,
        }
        for (conv_id, sender_id), msg_ids in grouped.items()
    ]


def compute_unread_count(conversation_id, user_id, last_read_message_id):
    query = db.session.query(func.count(Message.id)).filter(
        Message.conversation_id == conversation_id,
        Message.sender_id != user_id,
    )
    if last_read_message_id is not None:
        query = query.filter(Message.id > last_read_message_id)
    return int(query.scalar() or 0)


def mark_conversation_read(conversation_id, user_id, up_to_message_id=None):
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, "User account is unavailable or inactive", 403

    conversation = db.session.get(Conversation, conversation_id)
    if not conversation:
        return None, "Conversation not found", 404

    membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=user_id,
    ).first()
    if not membership:
        return None, "You are not a member of this conversation", 403

    target_query = Message.query.options(selectinload(Message.receipts)).filter(
        Message.conversation_id == conversation_id,
        Message.sender_id != user_id,
    )
    if up_to_message_id is not None:
        target_query = target_query.filter(Message.id <= up_to_message_id)

    unread_messages = target_query.order_by(Message.id.asc()).all()

    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    read_message_ids = []
    max_seen_id = membership.last_read_message_id or 0

    for msg in unread_messages:
        if msg.id > max_seen_id:
            max_seen_id = msg.id
        existing = next((r for r in msg.receipts if r.user_id == user_id), None)
        if existing and existing.read_at is not None:
            continue
        if existing:
            if existing.delivered_at is None:
                existing.delivered_at = now
            existing.read_at = now
        else:
            db.session.add(
                MessageReceipt(
                    message_id=msg.id,
                    user_id=user_id,
                    delivered_at=now,
                    read_at=now,
                )
            )
        read_message_ids.append(msg.id)

    # Also advance cursor if latest message in conversation is newer (e.g. own messages)
    latest_msg_id = (
        db.session.query(func.max(Message.id))
        .filter(Message.conversation_id == conversation_id)
        .scalar()
    )
    if latest_msg_id is not None:
        capped_latest = (
            min(latest_msg_id, up_to_message_id)
            if up_to_message_id is not None
            else latest_msg_id
        )
        if capped_latest > max_seen_id:
            max_seen_id = capped_latest

    if max_seen_id > 0:
        membership.last_read_message_id = max_seen_id
        membership.last_read_at = now

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to update read status", 500

    unread_count = compute_unread_count(
        conversation_id,
        user_id,
        membership.last_read_message_id,
    )

    return {
        "conversation_id": conversation_id,
        "reader_id": user_id,
        "reader_name": user.full_name,
        "message_ids": read_message_ids,
        "read_at": now_iso,
        "last_read_message_id": membership.last_read_message_id,
        "unread_count": unread_count,
    }, None, 200
