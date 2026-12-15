from flask import request
from flask_jwt_extended import decode_token
from flask_socketio import ConnectionRefusedError, emit, join_room, leave_room

from extensions import db
from models import Conversation, ConversationMember, User
from services.messaging_service import (
    broadcast_to_conversation_members,
    conversation_room_name,
    create_message as create_persisted_message,
    delete_message_record,
    mark_conversation_read,
    mark_messages_delivered_for_user,
    update_message as update_persisted_message,
    user_room_name,
)
from services.presence_service import (
    broadcast_presence,
    check_socket_rate_limit,
    get_connected_user,
    get_online_user_ids,
    register_session,
    set_typing_session,
    unregister_session,
)


def _extract_token(auth):
    if isinstance(auth, dict):
        raw_token = auth.get("token")
        if isinstance(raw_token, str) and raw_token.strip():
            token = raw_token.strip()
            if token.lower().startswith("bearer "):
                return token[7:].strip()
            return token

    auth_header = request.headers.get("Authorization", "")
    if isinstance(auth_header, str) and auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()

    return None


def _authenticate_token(token):
    if not token:
        return None

    try:
        decoded = decode_token(token)
        user_id = int(decoded.get("sub"))
    except Exception:
        return None

    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None

    return user


def _parse_positive_int(data, field_name):
    if not isinstance(data, dict):
        return None
    raw_id = data.get(field_name)
    if isinstance(raw_id, bool) or raw_id is None:
        return None
    try:
        parsed_id = int(raw_id)
    except (ValueError, TypeError):
        return None
    return parsed_id if parsed_id > 0 else None


def _require_active_socket_user():
    session_user = get_connected_user(request.sid)
    if not session_user:
        return None, {"success": False, "message": "Authentication required."}

    user = db.session.get(User, session_user["user_id"])
    if not user or not user.is_active:
        unregister_session(request.sid)
        return None, {"success": False, "message": "Account is inactive or unavailable."}

    return user, None


def register_socket_events(socketio):
    """Register authenticated Socket.IO connection, presence, typing, receipt, and messaging events."""

    @socketio.on("connect")
    def handle_connect(auth=None):
        token = _extract_token(auth)
        user = _authenticate_token(token)

        if not user:
            raise ConnectionRefusedError("Unauthorized socket connection.")

        became_online = register_session(request.sid, user)

        join_room(user_room_name(user.id))
        emit(
            "connected",
            {
                "success": True,
                "user": {
                    "id": user.id,
                    "full_name": user.full_name,
                    "email": user.email,
                    "is_online": True,
                    "last_seen_at": user.last_seen_at.isoformat() if user.last_seen_at else None,
                },
            },
        )

        # Mark undelivered messages as delivered and notify their senders
        try:
            delivered_batches = mark_messages_delivered_for_user(user.id)
            for batch in delivered_batches:
                socketio.emit("messages_delivered", batch, to=user_room_name(batch["sender_id"]))
        except Exception:
            db.session.rollback()

        if became_online:
            try:
                broadcast_presence(
                    socketio,
                    user.id,
                    is_online=True,
                    last_seen_at_iso=user.last_seen_at.isoformat() if user.last_seen_at else None,
                )
            except Exception:
                db.session.rollback()

        return True

    @socketio.on("disconnect")
    def handle_disconnect():
        user_id, became_offline, last_seen_at_iso, stopped_typing_convs = unregister_session(
            request.sid
        )
        if not user_id:
            return

        for conv_id in stopped_typing_convs:
            broadcast_to_conversation_members(
                socketio,
                conv_id,
                "user_typing",
                {
                    "conversation_id": conv_id,
                    "user_id": user_id,
                    "is_typing": False,
                },
                exclude_user_id=user_id,
            )

        if became_offline:
            broadcast_presence(
                socketio,
                user_id,
                is_online=False,
                last_seen_at_iso=last_seen_at_iso,
            )

    @socketio.on("join_conversation")
    def handle_join_conversation(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not check_socket_rate_limit(user.id, "room_read", max_events=40, window_seconds=10):
            err = {"success": False, "message": "Rate limit exceeded."}
            emit("socket_error", err)
            return err

        conversation_id = _parse_positive_int(data, "conversation_id")
        if not conversation_id:
            err = {"success": False, "message": "Invalid conversation_id."}
            emit("socket_error", err)
            return err

        conversation = db.session.get(Conversation, conversation_id)
        if not conversation:
            err = {"success": False, "message": "Conversation not found."}
            emit("socket_error", err)
            return err

        membership = ConversationMember.query.filter_by(
            conversation_id=conversation_id,
            user_id=user.id,
        ).first()
        if not membership:
            err = {
                "success": False,
                "message": "You are not authorized to join this conversation.",
            }
            emit("socket_error", err)
            return err

        room = conversation_room_name(conversation_id)
        join_room(room)
        payload = {
            "success": True,
            "conversation_id": conversation_id,
            "room": room,
        }
        emit("joined_conversation", payload)
        return payload

    @socketio.on("leave_conversation")
    def handle_leave_conversation(data=None):
        session_user = get_connected_user(request.sid)
        if not session_user:
            return {"success": False, "message": "Authentication required."}

        conversation_id = _parse_positive_int(data, "conversation_id")
        if not conversation_id:
            return {"success": False, "message": "Invalid conversation_id."}

        room = conversation_room_name(conversation_id)
        leave_room(room)
        payload = {
            "success": True,
            "conversation_id": conversation_id,
            "room": room,
        }
        emit("left_conversation", payload)
        return payload

    @socketio.on("send_message")
    def handle_send_message(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not check_socket_rate_limit(user.id, "messaging", max_events=30, window_seconds=10):
            err = {"success": False, "message": "Rate limit exceeded. Please slow down."}
            emit("socket_error", err)
            return err

        conversation_id = _parse_positive_int(data, "conversation_id")
        if not conversation_id:
            err = {"success": False, "message": "Invalid conversation_id."}
            emit("socket_error", err)
            return err

        msg_data, already_existed, err_msg, _status_code = create_persisted_message(
            conversation_id=conversation_id,
            sender_id=user.id,
            content=data.get("content") if isinstance(data, dict) else None,
            client_message_id=data.get("client_message_id") if isinstance(data, dict) else None,
            online_user_ids=get_online_user_ids(),
        )

        if err_msg:
            err = {"success": False, "message": err_msg}
            emit("socket_error", err)
            return err

        if not already_existed:
            broadcast_to_conversation_members(
                socketio,
                conversation_id,
                "new_message",
                msg_data,
            )

        return {
            "success": True,
            "duplicate": already_existed,
            "data": msg_data,
        }

    @socketio.on("edit_message")
    def handle_edit_message(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not check_socket_rate_limit(user.id, "messaging", max_events=30, window_seconds=10):
            err = {"success": False, "message": "Rate limit exceeded. Please slow down."}
            emit("socket_error", err)
            return err

        conversation_id = _parse_positive_int(data, "conversation_id")
        message_id = _parse_positive_int(data, "message_id")
        if not conversation_id or not message_id:
            err = {"success": False, "message": "Invalid conversation_id or message_id."}
            emit("socket_error", err)
            return err

        updated_data, err_msg, _status_code = update_persisted_message(
            conversation_id=conversation_id,
            message_id=message_id,
            current_user_id=user.id,
            content=data.get("content") if isinstance(data, dict) else None,
        )

        if err_msg:
            err = {"success": False, "message": err_msg}
            emit("socket_error", err)
            return err

        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "message_updated",
            updated_data,
        )

        return {
            "success": True,
            "data": updated_data,
        }

    @socketio.on("delete_message")
    def handle_delete_message(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not check_socket_rate_limit(user.id, "messaging", max_events=30, window_seconds=10):
            err = {"success": False, "message": "Rate limit exceeded. Please slow down."}
            emit("socket_error", err)
            return err

        conversation_id = _parse_positive_int(data, "conversation_id")
        message_id = _parse_positive_int(data, "message_id")
        if not conversation_id or not message_id:
            err = {"success": False, "message": "Invalid conversation_id or message_id."}
            emit("socket_error", err)
            return err

        deleted_payload, err_msg, _status_code = delete_message_record(
            conversation_id=conversation_id,
            message_id=message_id,
            current_user_id=user.id,
        )

        if err_msg:
            err = {"success": False, "message": err_msg}
            emit("socket_error", err)
            return err

        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "message_deleted",
            deleted_payload,
        )

        return {
            "success": True,
            "data": deleted_payload,
        }

    @socketio.on("typing")
    def handle_typing(data=None):
        """Ephemeral typing indicator broadcast (zero DB writes)."""
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err

        if not check_socket_rate_limit(user.id, "typing", max_events=25, window_seconds=10):
            return {"success": False, "message": "Typing rate limit exceeded."}

        conversation_id = _parse_positive_int(data, "conversation_id")
        if not conversation_id or not isinstance(data, dict):
            return {"success": False, "message": "Invalid conversation_id."}

        membership = ConversationMember.query.filter_by(
            conversation_id=conversation_id,
            user_id=user.id,
        ).first()
        if not membership:
            return {"success": False, "message": "Unauthorized."}

        is_typing = bool(data.get("is_typing"))
        set_typing_session(request.sid, conversation_id, user.id, is_typing)

        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "user_typing",
            {
                "conversation_id": conversation_id,
                "user_id": user.id,
                "full_name": user.full_name,
                "is_typing": is_typing,
            },
            exclude_user_id=user.id,
        )

        return {"success": True, "conversation_id": conversation_id, "is_typing": is_typing}

    @socketio.on("mark_read")
    def handle_mark_read(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not check_socket_rate_limit(user.id, "room_read", max_events=40, window_seconds=10):
            err = {"success": False, "message": "Rate limit exceeded."}
            emit("socket_error", err)
            return err

        conversation_id = _parse_positive_int(data, "conversation_id")
        if not conversation_id:
            err = {"success": False, "message": "Invalid conversation_id."}
            emit("socket_error", err)
            return err

        up_to_id = _parse_positive_int(data, "up_to_message_id")
        result, err_msg, _status_code = mark_conversation_read(
            conversation_id=conversation_id,
            user_id=user.id,
            up_to_message_id=up_to_id,
        )

        if err_msg:
            err = {"success": False, "message": err_msg}
            emit("socket_error", err)
            return err

        if result["message_ids"]:
            broadcast_to_conversation_members(
                socketio,
                conversation_id,
                "messages_read",
                result,
                exclude_user_id=user.id,
            )

        # Synchronize unread count across all sessions of the reading user
        socketio.emit(
            "unread_updated",
            {
                "conversation_id": conversation_id,
                "unread_count": result["unread_count"],
                "last_read_message_id": result["last_read_message_id"],
                "last_read_at": result["read_at"],
            },
            to=user_room_name(user.id),
        )

        return {"success": True, "data": result}
