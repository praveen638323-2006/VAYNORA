import logging
import time
from flask import current_app, request
from flask_jwt_extended import decode_token
from flask_socketio import ConnectionRefusedError, emit, join_room, leave_room

logger = logging.getLogger("vaynora.sockets")

from extensions import db
from models import ConversationMember, User
from services.auth_security_service import is_jwt_revoked
from services.call_service import (
    cleanup_calls_for_user,
    end_call_session,
    get_call,
    mark_call_answered,
    start_call_session,
)
from services.collision_service import (
    cleanup_agent_viewing_for_user,
    remove_agent_viewing,
    set_agent_viewing,
)
from services.game_service import (
    apply_game_move,
    create_game_session,
    join_game_session,
    leave_game_session,
    mark_player_connection,
    record_completed_match,
    rematch_game_session,
    start_game_session,
    toggle_player_ready,
)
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
from services.rbac_service import verify_conversation_access
from services.transport_security import is_socket_origin_allowed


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
        return None, None

    try:
        decoded = decode_token(token)
        if decoded.get("type") not in (None, "access"):
            return None, None
        if is_jwt_revoked(decoded):
            return None, None
        user_id = int(decoded.get("sub"))
    except Exception:
        return None, None

    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, None

    return user, decoded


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

    if session_user.get("auth_jti"):
        revoked = is_jwt_revoked({
            "jti": session_user.get("auth_jti"),
            "sid": session_user.get("auth_sid"),
        })
        if revoked:
            unregister_session(request.sid)
            return None, {"success": False, "message": "Session has been revoked."}

    user = db.session.get(User, session_user["user_id"])
    if not user or not user.is_active:
        unregister_session(request.sid)
        return None, {"success": False, "message": "Account is inactive or unavailable."}

    return user, None


def register_socket_events(socketio):
    """Register authenticated Socket.IO connection, presence, typing, receipt, and messaging events."""

    @socketio.on("connect")
    def handle_connect(auth=None):
        if current_app.config.get("ENFORCE_WSS") and not request.is_secure:
            raise ConnectionRefusedError(
                "Secure WebSocket (WSS/HTTPS) transport is required."
            )

        allowed_origins = current_app.config.get("CORS_ORIGINS", [])
        require_origin = bool(current_app.config.get("SOCKET_REQUIRE_ORIGIN", False))
        origin = request.headers.get("Origin")
        if not is_socket_origin_allowed(origin, allowed_origins, require_origin=require_origin):
            raise ConnectionRefusedError("Unauthorized Socket.IO origin.")

        token = _extract_token(auth)
        user, decoded = _authenticate_token(token)

        if not user:
            raise ConnectionRefusedError("Unauthorized socket connection.")

        became_online = register_session(
            request.sid,
            user,
            auth_sid=decoded.get("sid") if isinstance(decoded, dict) else None,
            auth_jti=decoded.get("jti") if isinstance(decoded, dict) else None,
        )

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

        for ws_id, conv_id, remaining in cleanup_agent_viewing_for_user(user_id, request.sid):
            broadcast_to_conversation_members(
                socketio,
                conv_id,
                "workspace:viewers_updated",
                {"workspace_id": ws_id, "conversation_id": conv_id, "viewers": remaining},
            )

        if became_offline:
            for ended_call in cleanup_calls_for_user(user_id):
                peer_id = (
                    ended_call["callee_id"]
                    if int(user_id) == int(ended_call["caller_id"])
                    else ended_call["caller_id"]
                )
                socketio.emit(
                    "call:end",
                    {
                        "call_id": ended_call["call_id"],
                        "conversation_id": ended_call["conversation_id"],
                        "ended_by": user_id,
                        "reason": "disconnected",
                    },
                    to=user_room_name(peer_id),
                )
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

        _conversation, _membership, access_err, _status = verify_conversation_access(
            conversation_id, user.id
        )
        if access_err:
            err = {"success": False, "message": access_err}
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
        started_at = time.perf_counter()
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

        try:
            msg_data, already_existed, err_msg, _status_code = create_persisted_message(
                conversation_id=conversation_id,
                sender_id=user.id,
                content=data.get("content") if isinstance(data, dict) else None,
                client_message_id=data.get("client_message_id") if isinstance(data, dict) else None,
                online_user_ids=get_online_user_ids(),
            )
        except Exception:
            logger.exception("Unexpected error persisting socket message conv_id=%s", conversation_id)
            err = {"success": False, "message": "Unable to send message right now. Please retry."}
            emit("socket_error", err)
            return err

        if err_msg:
            err = {"success": False, "message": err_msg}
            emit("socket_error", err)
            return err

        if not already_existed:
            try:
                broadcast_to_conversation_members(
                    socketio,
                    conversation_id,
                    "new_message",
                    msg_data,
                )
            except Exception:
                logger.warning(
                    "Broadcast failed after message persisted conv_id=%s",
                    conversation_id,
                )

        elapsed_ms = (time.perf_counter() - started_at) * 1000.0
        if elapsed_ms >= 1000.0:
            logger.warning(
                "slow_socket_send conv_id=%s dup=%s duration_ms=%.1f",
                conversation_id,
                already_existed,
                elapsed_ms,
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

        conversation, _membership, access_err, _status = verify_conversation_access(
            conversation_id, user.id
        )
        if access_err:
            return {"success": False, "message": access_err}

        is_typing = bool(data.get("is_typing"))
        set_typing_session(request.sid, conversation_id, user.id, is_typing)

        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "user_typing",
            {
                "conversation_id": conversation_id,
                "workspace_id": conversation.workspace_id,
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

        socketio.emit(
            "unread_updated",
            {
                "conversation_id": conversation_id,
                "workspace_id": result.get("workspace_id"),
                "unread_count": result["unread_count"],
                "last_read_message_id": result["last_read_message_id"],
                "last_read_at": result["read_at"],
            },
            to=user_room_name(user.id),
        )

        return {"success": True, "data": result}

    # ==========================================
    # WEBRTC 1:1 VOICE & VIDEO CALL SIGNALING
    # ==========================================

    def _resolve_personal_call_peer(conversation_id, caller_id):
        conversation, _membership, err_msg, _status = verify_conversation_access(
            conversation_id, caller_id
        )
        if err_msg:
            return None, None, err_msg
        if conversation.conversation_type != "personal":
            return None, None, "Voice and video calls are currently supported in one-to-one chats only."
        members = ConversationMember.query.filter_by(conversation_id=conversation_id).all()
        peers = [m.user_id for m in members if int(m.user_id) != int(caller_id)]
        if len(peers) != 1:
            return None, None, "Unable to determine call recipient."
        return conversation, int(peers[0]), None

    @socketio.on("call:offer")
    def handle_call_offer(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not check_socket_rate_limit(user.id, "call_signal", max_events=20, window_seconds=10):
            err = {"success": False, "message": "Rate limit exceeded."}
            emit("socket_error", err)
            return err

        if not isinstance(data, dict):
            return {"success": False, "message": "Invalid call offer payload."}

        call_id = str(data.get("call_id") or "").strip()[:80]
        conversation_id = _parse_positive_int(data, "conversation_id")
        offer = data.get("offer")
        call_type = "video" if str(data.get("call_type") or "").lower() == "video" else "audio"

        if not call_id or not conversation_id or not isinstance(offer, dict) or not offer.get("sdp"):
            return {"success": False, "message": "Invalid call_id, conversation_id, or SDP offer."}

        _conv, peer_id, access_err = _resolve_personal_call_peer(conversation_id, user.id)
        if access_err:
            return {"success": False, "message": access_err}

        from services.block_service import is_blocked_between
        if is_blocked_between(user.id, peer_id):
            return {"success": False, "message": "Calls are blocked between you and this user."}

        session, start_err = start_call_session(call_id, conversation_id, user.id, peer_id, call_type)
        if start_err:
            return {"success": False, "message": start_err}

        socketio.emit(
            "call:offer",
            {
                "call_id": session["call_id"],
                "conversation_id": session["conversation_id"],
                "call_type": session["call_type"],
                "offer": offer,
                "caller": {
                    "id": user.id,
                    "full_name": user.full_name,
                    "email": user.email,
                    "profile_picture": user.profile_picture,
                },
            },
            to=user_room_name(peer_id),
        )
        return {"success": True, "call": session}

    @socketio.on("call:answer")
    def handle_call_answer(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err

        if not isinstance(data, dict):
            return {"success": False, "message": "Invalid call answer payload."}

        call_id = str(data.get("call_id") or "").strip()[:80]
        answer = data.get("answer")
        if not call_id or not isinstance(answer, dict) or not answer.get("sdp"):
            return {"success": False, "message": "Invalid call_id or SDP answer."}

        session, ans_err = mark_call_answered(call_id, user.id)
        if ans_err:
            return {"success": False, "message": ans_err}

        socketio.emit(
            "call:answer",
            {
                "call_id": session["call_id"],
                "conversation_id": session["conversation_id"],
                "answer": answer,
                "answered_by": user.id,
            },
            to=user_room_name(session["caller_id"]),
        )
        return {"success": True, "call": session}

    @socketio.on("call:ice-candidate")
    def handle_call_ice_candidate(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err

        if not check_socket_rate_limit(user.id, "call_ice", max_events=120, window_seconds=10):
            return {"success": False, "message": "Rate limit exceeded."}

        if not isinstance(data, dict):
            return {"success": False, "message": "Invalid ICE candidate payload."}

        call_id = str(data.get("call_id") or "").strip()[:80]
        candidate = data.get("candidate")
        if not call_id or not isinstance(candidate, dict):
            return {"success": False, "message": "Invalid call_id or ICE candidate."}

        session = get_call(call_id)
        if not session:
            return {"success": False, "message": "Call session not found."}
        if int(user.id) not in (int(session["caller_id"]), int(session["callee_id"])):
            return {"success": False, "message": "Not authorized for this call session."}

        peer_id = session["callee_id"] if int(user.id) == int(session["caller_id"]) else session["caller_id"]
        socketio.emit(
            "call:ice-candidate",
            {
                "call_id": session["call_id"],
                "conversation_id": session["conversation_id"],
                "candidate": candidate,
                "from_user_id": user.id,
            },
            to=user_room_name(peer_id),
        )
        return {"success": True}

    @socketio.on("call:reject")
    def handle_call_reject(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err

        call_id = str((data or {}).get("call_id") or "").strip()[:80] if isinstance(data, dict) else ""
        if not call_id:
            return {"success": False, "message": "Invalid call_id."}

        session, err = end_call_session(call_id, user.id)
        if err:
            return {"success": False, "message": err}

        peer_id = session["callee_id"] if int(user.id) == int(session["caller_id"]) else session["caller_id"]
        socketio.emit(
            "call:reject",
            {
                "call_id": session["call_id"],
                "conversation_id": session["conversation_id"],
                "rejected_by": user.id,
                "reason": str((data or {}).get("reason") or "rejected")[:40],
            },
            to=user_room_name(peer_id),
        )
        return {"success": True}

    @socketio.on("call:end")
    def handle_call_end(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err

        call_id = str((data or {}).get("call_id") or "").strip()[:80] if isinstance(data, dict) else ""
        if not call_id:
            return {"success": False, "message": "Invalid call_id."}

        session, err = end_call_session(call_id, user.id)
        if err:
            return {"success": False, "message": err}

        peer_id = session["callee_id"] if int(user.id) == int(session["caller_id"]) else session["caller_id"]
        socketio.emit(
            "call:end",
            {
                "call_id": session["call_id"],
                "conversation_id": session["conversation_id"],
                "ended_by": user.id,
                "reason": str((data or {}).get("reason") or "ended")[:40],
            },
            to=user_room_name(peer_id),
        )
        return {"success": True}

    # ==========================================
    # VAYNORA GAME HUB (ISOLATED MULTIPLAYER)
    # ==========================================

    def _emit_game_update(game_snapshot):
        for player in game_snapshot.get("players") or []:
            socketio.emit(
                "game:updated",
                {"game": game_snapshot},
                to=user_room_name(player["id"]),
            )

    @socketio.on("game:create")
    def handle_game_create(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_type = str((data or {}).get("game_type") or "").strip().lower()
        invited_id = _parse_positive_int(data, "invited_user_id")
        options = (data or {}).get("options") if isinstance((data or {}).get("options"), dict) else None
        game, err = create_game_session(game_type, user, invited_user_id=invited_id, options=options)
        if err:
            return {"success": False, "message": err}
        if invited_id:
            socketio.emit("game:invite", {"game": game, "from_user": user.full_name}, to=user_room_name(invited_id))
        return {"success": True, "game": game}

    @socketio.on("game:join")
    def handle_game_join(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_id = str((data or {}).get("game_id") or "").strip().upper()
        game, err = join_game_session(game_id, user)
        if err:
            return {"success": False, "message": err}
        _emit_game_update(game)
        return {"success": True, "game": game}

    @socketio.on("game:ready")
    def handle_game_ready(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_id = str((data or {}).get("game_id") or "").strip().upper()
        ready = bool((data or {}).get("ready", True))
        game, err = toggle_player_ready(game_id, user.id, ready=ready)
        if err:
            return {"success": False, "message": err}
        _emit_game_update(game)
        return {"success": True, "game": game}

    @socketio.on("game:start")
    def handle_game_start(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_id = str((data or {}).get("game_id") or "").strip().upper()
        game, err = start_game_session(game_id, user.id)
        if err:
            return {"success": False, "message": err}
        _emit_game_update(game)
        return {"success": True, "game": game}

    @socketio.on("game:move")
    def handle_game_move(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        if not isinstance(data, dict):
            return {"success": False, "message": "Invalid game move payload."}
        game_id = str(data.get("game_id") or "").strip().upper()
        game, err = apply_game_move(game_id, user.id, data.get("move") or {})
        if err:
            return {"success": False, "message": err}
        if game.get("status") == "finished":
            record_completed_match(game)
        _emit_game_update(game)
        return {"success": True, "game": game}

    @socketio.on("game:invite_contact")
    def handle_game_invite_contact(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_id = str((data or {}).get("game_id") or "").strip().upper()
        target_id = _parse_positive_int(data, "user_id")
        if not game_id or not target_id:
            return {"success": False, "message": "Invalid invite payload."}
        from services.game_service import get_game_session
        game = get_game_session(game_id)
        if not game or not any(p["id"] == user.id for p in game["players"]):
            return {"success": False, "message": "Game session not found or unauthorized."}
        socketio.emit("game:invite", {"game": game, "from_user": user.full_name}, to=user_room_name(target_id))
        return {"success": True}

    @socketio.on("game:rematch")
    def handle_game_rematch(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_id = str((data or {}).get("game_id") or "").strip().upper()
        game, err = rematch_game_session(game_id, user.id)
        if err:
            return {"success": False, "message": err}
        _emit_game_update(game)
        return {"success": True, "game": game}

    @socketio.on("game:leave")
    def handle_game_leave(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        game_id = str((data or {}).get("game_id") or "").strip().upper()
        ended = leave_game_session(game_id, user.id)
        if ended:
            _emit_game_update(ended)
        mark_player_connection(user.id, True)
        return {"success": True}

    @socketio.on("workspace:viewing")
    def handle_workspace_viewing(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            emit("socket_error", auth_err)
            return auth_err
        workspace_id = _parse_positive_int(data, "workspace_id")
        conversation_id = _parse_positive_int(data, "conversation_id")
        mode = str((data or {}).get("mode") or "viewing").strip().lower()
        if not workspace_id or not conversation_id:
            return {"success": False, "message": "Invalid workspace_id or conversation_id."}

        conv, _mem, err_msg, _code = verify_conversation_access(conversation_id, user.id)
        if err_msg or conv.workspace_id != workspace_id:
            return {"success": False, "message": err_msg or "Conversation does not belong to workspace."}

        viewers = set_agent_viewing(
            workspace_id, conversation_id, user.id, user.full_name, request.sid, mode=mode
        )
        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "workspace:viewers_updated",
            {"workspace_id": workspace_id, "conversation_id": conversation_id, "viewers": viewers},
        )
        return {"success": True, "viewers": viewers}

    @socketio.on("workspace:stop_viewing")
    def handle_workspace_stop_viewing(data=None):
        user, auth_err = _require_active_socket_user()
        if auth_err:
            return auth_err
        workspace_id = _parse_positive_int(data, "workspace_id")
        conversation_id = _parse_positive_int(data, "conversation_id")
        if not workspace_id or not conversation_id:
            return {"success": False, "message": "Invalid workspace_id or conversation_id."}

        viewers = remove_agent_viewing(workspace_id, conversation_id, user.id)
        broadcast_to_conversation_members(
            socketio,
            conversation_id,
            "workspace:viewers_updated",
            {"workspace_id": workspace_id, "conversation_id": conversation_id, "viewers": viewers},
        )
        return {"success": True, "viewers": viewers}
