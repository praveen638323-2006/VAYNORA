from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from extensions import db
from models import (
    Conversation,
    ConversationMember,
    Message,
    MessageReceipt,
    User,
    Workspace,
    WorkspaceMember,
)
from services.encryption_service import (
    DecryptionError,
    EncryptionError,
    decrypt_message,
    encrypt_message,
)
from services.key_manager import KeyManagementError
from services.rbac_service import verify_conversation_access

MAX_MESSAGE_LENGTH = 10000
MAX_CLIENT_MESSAGE_ID_LENGTH = 64


def user_room_name(user_id):
    return f"user:{user_id}"


def conversation_room_name(conversation_id):
    return f"conversation:{conversation_id}"


def resolve_message_content(message):
    """
    Resolve plaintext content for an authorized caller using strict state dispatch:
    - Encrypted records decrypt via AES-256-GCM (never falling back to plaintext).
    - Legacy plaintext records return existing content during the M4 bridge.
    - Incomplete or unrecognized states fail closed.
    """
    # Attachments may also carry an encrypted caption in the normal message
    # content columns. Legacy attachments without a caption remain empty.
    is_attachment = (
        getattr(message, "message_type", "text") in {"file", "voice"}
        and bool(getattr(message, "attachment_storage_name", None))
    )
    status = getattr(message, "encryption_status", "plaintext")
    if is_attachment and status == "plaintext" and not getattr(message, "content_ciphertext", None):
        return getattr(message, "content", None) or ""

    if status == "encrypted":
        ciphertext = getattr(message, "content_ciphertext", None)
        nonce = getattr(message, "content_nonce", None)
        key_version = getattr(message, "encryption_key_version", None)
        if not ciphertext or not nonce or not key_version:
            raise DecryptionError("Encrypted message payload is incomplete.")
        return decrypt_message(
            ciphertext,
            nonce,
            key_version,
            conversation_id=message.conversation_id,
            sender_id=message.sender_id,
        )

    if status == "plaintext":
        if getattr(message, "content_ciphertext", None) is not None:
            raise DecryptionError("Plaintext message has unexpected ciphertext state.")
        if isinstance(getattr(message, "content", None), str):
            return message.content
        raise DecryptionError("Plaintext message content is unavailable.")

    raise DecryptionError("Unsupported message encryption status.")


def _serialize_message_preview(related_message):
    """Return a safe, compact preview without recursively serializing relations."""
    if related_message is None:
        return None
    try:
        preview_content = resolve_message_content(related_message)
    except (EncryptionError, KeyManagementError):
        preview_content = "[Unable to decrypt message]"
    sender = getattr(related_message, "sender", None)
    return {
        "id": related_message.id,
        "conversation_id": related_message.conversation_id,
        "sender_id": related_message.sender_id,
        "sender_name": sender.full_name if sender else None,
        "content": preview_content,
        "message_type": getattr(related_message, "message_type", "text"),
        "created_at": related_message.created_at.isoformat() if related_message.created_at else None,
    }


def serialize_message(message, include_sender_name=False, current_user_id=None):
    """Serialize a message and its interaction metadata for chat clients.
    Interaction relationships are accessed defensively so older call sites remain
    compatible. Callers may pass current_user_id to receive the viewer's saved state.
    """
    resolved_content = resolve_message_content(message)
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

    conversation_obj = getattr(message, "conversation", None)
    reply_message = getattr(message, "reply_to", None)
    forwarded_message = getattr(message, "forwarded_from", None)
    pinned_by_user = getattr(message, "pinned_by_user", None)

    # Group reactions for the chat UI while retaining user IDs for ownership
    # indicators and future reaction detail views.
    reactions_by_emoji = {}
    for reaction in (getattr(message, "reactions", None) or []):
        group = reactions_by_emoji.setdefault(reaction.emoji, {
            "emoji": reaction.emoji,
            "count": 0,
            "user_ids": [],
            "is_mine": False,
        })
        group["count"] += 1
        group["user_ids"].append(reaction.user_id)
        if current_user_id is not None and reaction.user_id == current_user_id:
            group["is_mine"] = True
    reactions = list(reactions_by_emoji.values())

    saved_entries = getattr(message, "saved_entries", None) or []
    saved_by_me = (
        any(entry.user_id == current_user_id for entry in saved_entries)
        if current_user_id is not None else None
    )

    payload = {
        "id": message.id,
        "conversation_id": message.conversation_id,
        "workspace_id": conversation_obj.workspace_id if conversation_obj else None,
        "sender_id": message.sender_id,
        "content": resolved_content,
        "encryption_status": getattr(message, "encryption_status", "plaintext"),
        "message_type": message.message_type,
        "attachment": ({
            "name": message.attachment_original_name,
            "mime_type": message.attachment_mime_type,
            "size": message.attachment_size,
            "download_url": f"/conversations/{message.conversation_id}/messages/{message.id}/attachment",
        } if getattr(message, "attachment_storage_name", None) else None),
        "client_message_id": message.client_message_id,
        "created_at": message.created_at.isoformat(),
        "updated_at": message.updated_at.isoformat() if message.updated_at else None,
        "expires_at": message.expires_at.isoformat() if getattr(message, "expires_at", None) else None,
        "delivery_status": delivery_status,
        "delivered_to": delivered_to,
        "read_by": read_by,
        "reply_to_message_id": getattr(message, "reply_to_message_id", None),
        "reply_to": _serialize_message_preview(reply_message),
        "forwarded_from_message_id": getattr(message, "forwarded_from_message_id", None),
        "forwarded_from": _serialize_message_preview(forwarded_message),
        "is_pinned": bool(getattr(message, "is_pinned", False)),
        "pinned_by": getattr(message, "pinned_by", None),
        "pinned_by_name": pinned_by_user.full_name if pinned_by_user else None,
        "pinned_at": getattr(message, "pinned_at", None).isoformat() if getattr(message, "pinned_at", None) else None,
        "reactions": reactions,
    }
    if current_user_id is not None:
        payload["saved_by_me"] = saved_by_me
    if include_sender_name:
        sender = getattr(message, "sender", None)
        payload["sender_name"] = sender.full_name if sender else None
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
    conversation = db.session.get(Conversation, conversation_id)
    if not conversation:
        return []

    query = db.session.query(ConversationMember.user_id).filter(
        ConversationMember.conversation_id == conversation_id
    )
    if conversation.workspace_id is not None:
        ws = db.session.get(Workspace, conversation.workspace_id)
        if not ws or not ws.is_active:
            return []
        active_ws_user_ids = (
            db.session.query(WorkspaceMember.user_id)
            .filter(
                WorkspaceMember.workspace_id == conversation.workspace_id,
                WorkspaceMember.status == "active",
            )
            .subquery()
        )
        query = query.filter(
            ConversationMember.user_id.in_(db.select(active_ws_user_ids.c.user_id))
        )

    rows = query.all()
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
    reply_to_message_id=None,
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

    conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, sender_id
    )
    if access_err:
        return None, False, access_err, access_status

    # Enforce group send_messages_policy ("admins" means only owner/admins can post)
    if (
        conversation.conversation_type == "group"
        and getattr(conversation, "send_messages_policy", "all") == "admins"
        and conversation.created_by != sender_id
        and (_membership is None or _membership.role != "admin")
    ):
        return None, False, "Only group owners and admins can send messages in this group.", 403

    from services.block_service import check_personal_conversation_block
    is_blocked, block_reason = check_personal_conversation_block(conversation, sender_id)
    if is_blocked:
        return None, False, block_reason, 403

    # A reply target must exist in this same conversation. This also prevents
    # cross-conversation message reference leakage.
    if reply_to_message_id in (None, ""):
        cleaned_reply_id = None
    else:
        try:
            cleaned_reply_id = int(reply_to_message_id)
            if cleaned_reply_id <= 0:
                raise ValueError
        except (TypeError, ValueError):
            return None, False, "Invalid reply_to_message_id", 400
        reply_target = Message.query.filter_by(
            id=cleaned_reply_id,
            conversation_id=conversation_id,
        ).first()
        if not reply_target:
            return None, False, "Reply target not found in this conversation", 404

    if cleaned_client_id:
        existing = (
            Message.query.options(
                selectinload(Message.sender),
                selectinload(Message.conversation),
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
            try:
                return serialize_message(existing, include_sender_name=True), True, None, 200
            except (EncryptionError, KeyManagementError):
                return None, False, "Unable to decrypt message content", 500

    try:
        encrypted = encrypt_message(
            cleaned_content,
            conversation_id=conversation_id,
            sender_id=sender_id,
        )
    except (EncryptionError, KeyManagementError):
        return None, False, "Message encryption is unavailable", 500

    now = datetime.now(timezone.utc)
    ttl_seconds = getattr(conversation, "disappearing_seconds", None)
    expires_at = (
        now + timedelta(seconds=int(ttl_seconds))
        if isinstance(ttl_seconds, int) and ttl_seconds > 0
        else None
    )
    message = Message(
        conversation_id=conversation_id,
        sender_id=sender_id,
        content=None,
        content_ciphertext=encrypted["ciphertext"],
        content_nonce=encrypted["nonce"],
        encryption_key_version=encrypted["key_version"],
        encryption_status="encrypted",
        message_type="text",
        client_message_id=cleaned_client_id,
        reply_to_message_id=cleaned_reply_id,
        created_at=now,
        expires_at=expires_at,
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
                selectinload(Message.conversation),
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
                    selectinload(Message.conversation),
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
                try:
                    return serialize_message(existing, include_sender_name=True), True, None, 200
                except (EncryptionError, KeyManagementError):
                    return None, False, "Unable to decrypt message content", 500
        return None, False, "Failed to send message", 500
    except (EncryptionError, KeyManagementError):
        db.session.rollback()
        return None, False, "Unable to decrypt message content", 500
    except Exception:
        db.session.rollback()
        return None, False, "Failed to send message", 500


def update_message(conversation_id, message_id, current_user_id, content):
    cleaned_content, content_err = _validate_content(content)
    if content_err:
        return None, content_err[0], content_err[1]

    _conv, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return None, access_err, access_status

    message = (
        Message.query.options(
            selectinload(Message.sender),
            selectinload(Message.conversation),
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
        encrypted = encrypt_message(
            cleaned_content,
            conversation_id=conversation_id,
            sender_id=message.sender_id,
        )
    except (EncryptionError, KeyManagementError):
        return None, "Message encryption is unavailable", 500

    try:
        message.content = None
        message.content_ciphertext = encrypted["ciphertext"]
        message.content_nonce = encrypted["nonce"]
        message.encryption_key_version = encrypted["key_version"]
        message.encryption_status = "encrypted"
        message.updated_at = datetime.now(timezone.utc)
        db.session.commit()
        return serialize_message(message, include_sender_name=True), None, 200
    except (EncryptionError, KeyManagementError):
        db.session.rollback()
        return None, "Unable to decrypt message content", 500
    except Exception:
        db.session.rollback()
        return None, "Failed to update message", 500


def delete_message_record(conversation_id, message_id, current_user_id):
    conversation, _membership, access_err, access_status = verify_conversation_access(
        conversation_id, current_user_id
    )
    if access_err:
        return None, access_err, access_status

    message = Message.query.filter_by(
        id=message_id,
        conversation_id=conversation_id,
    ).first()
    if not message:
        return None, "Message not found", 404

    if message.sender_id != current_user_id:
        return None, "You can only delete your own messages", 403

    try:
        workspace_id = conversation.workspace_id
        db.session.delete(message)
        db.session.commit()
        return {
            "id": message_id,
            "conversation_id": conversation_id,
            "workspace_id": workspace_id,
        }, None, 200
    except Exception:
        db.session.rollback()
        return None, "Failed to delete message", 500


def mark_messages_delivered_for_user(user_id):
    """
    When a user connects online, mark any undelivered messages in their
    authorized personal or active workspace conversations as delivered.
    """
    active_ws_subq = (
        db.session.query(WorkspaceMember.workspace_id)
        .join(Workspace, Workspace.id == WorkspaceMember.workspace_id)
        .filter(
            WorkspaceMember.user_id == user_id,
            WorkspaceMember.status == "active",
            Workspace.is_active.is_(True),
        )
        .subquery()
    )
    conv_ids = [
        row[0]
        for row in db.session.query(ConversationMember.conversation_id)
        .join(Conversation, Conversation.id == ConversationMember.conversation_id)
        .filter(
            ConversationMember.user_id == user_id,
            or_(
                Conversation.workspace_id.is_(None),
                Conversation.workspace_id.in_(db.select(active_ws_subq.c.workspace_id)),
            ),
        )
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

    conversation, membership, access_err, access_status = verify_conversation_access(
        conversation_id, user_id
    )
    if access_err:
        return None, access_err, access_status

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
        "workspace_id": conversation.workspace_id,
        "reader_id": user_id,
        "reader_name": user.full_name,
        "message_ids": read_message_ids,
        "read_at": now_iso,
        "last_read_message_id": membership.last_read_message_id,
        "unread_count": unread_count,
    }, None, 200
