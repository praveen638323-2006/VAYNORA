from datetime import datetime, timezone

from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from extensions import db, socketio
from models import (
    Conversation,
    Task,
    User,
    WorkspaceApproval,
    WorkspaceApprovalHistory,
    WorkspaceConversationState,
    WorkspaceConversationTag,
    WorkspaceInternalNote,
)
from models.workspace_ops import (
    APPROVAL_STATUSES,
    INBOX_PRIORITIES,
    INBOX_STATUSES,
)
from services.encryption_service import EncryptionError
from services.key_manager import KeyManagementError
from services.rbac_service import (
    get_workspace_membership,
    has_workspace_permission,
    require_workspace_permission,
)
from services.workspace_service import (
    list_workspace_conversations,
    record_workspace_activity,
)

workspace_ops_bp = Blueprint("workspace_ops", __name__, url_prefix="/api/workspaces")


def _get_json_dict():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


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


def _emit_workspace_notification(target_user_id, payload):
    """Best-effort real-time notification to a specific workspace member."""
    if not target_user_id:
        return
    try:
        socketio.emit(
            "workspace_notification",
            payload,
            room=f"user:{int(target_user_id)}",
        )
    except Exception:
        pass


def _get_workspace_conversation(workspace_id, conversation_id):
    conv = db.session.get(Conversation, conversation_id)
    if not conv or conv.workspace_id != workspace_id:
        return None, (
            jsonify({"success": False, "message": "Conversation not found in this workspace"}),
            404,
        )
    return conv, None


# ---------------------------------------------------------------------------
# 1. Smart Inbox & Message Assignment
# ---------------------------------------------------------------------------

@workspace_ops_bp.route("/<int:workspace_id>/inbox", methods=["GET"])
@jwt_required()
def get_workspace_inbox(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.conversations.read"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    try:
        conversations = list_workspace_conversations(workspace.id, user.id)
    except (EncryptionError, KeyManagementError):
        current_app.logger.warning(
            "Failed to decrypt workspace inbox preview workspace_id=%s",
            workspace.id,
        )
        return jsonify({"success": False, "message": "Unable to decrypt workspace messages."}), 500

    state_rows = WorkspaceConversationState.query.filter_by(workspace_id=workspace.id).all()
    state_by_conv = {row.conversation_id: row.to_dict() for row in state_rows}

    tag_links = WorkspaceConversationTag.query.filter_by(workspace_id=workspace.id).all()
    tags_by_conv = {}
    for link in tag_links:
        if link.tag:
            tags_by_conv.setdefault(link.conversation_id, []).append(link.tag.to_dict())

    note_counts = dict(
        db.session.query(
            WorkspaceInternalNote.conversation_id,
            db.func.count(WorkspaceInternalNote.id),
        )
        .filter(WorkspaceInternalNote.workspace_id == workspace.id)
        .group_by(WorkspaceInternalNote.conversation_id)
        .all()
    )

    search_q = (request.args.get("q") or "").strip().lower()
    read_state = (request.args.get("read_state") or "all").strip().lower()
    assigned_filter = (request.args.get("assigned") or "all").strip().lower()
    assigned_to_raw = (request.args.get("assigned_to") or "").strip()
    status_filter = (request.args.get("status") or "").strip().lower()
    priority_filter = (request.args.get("priority") or "").strip().lower()
    tag_id_raw = (request.args.get("tag_id") or "").strip()
    tag_id_filter = None
    if tag_id_raw:
        try:
            tag_id_filter = int(tag_id_raw)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid tag_id filter"}), 400

    assigned_to_id = None
    if assigned_to_raw:
        try:
            assigned_to_id = int(assigned_to_raw)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid assigned_to filter"}), 400

    if status_filter and status_filter not in INBOX_STATUSES:
        return jsonify({"success": False, "message": "Invalid inbox status filter"}), 400
    if priority_filter and priority_filter not in INBOX_PRIORITIES:
        return jsonify({"success": False, "message": "Invalid inbox priority filter"}), 400

    items = []
    for conv in conversations:
        conv_id = conv.get("conversation_id")
        state = state_by_conv.get(conv_id) or {
            "conversation_id": conv_id,
            "workspace_id": workspace.id,
            "status": "open",
            "priority": "medium",
            "assigned_to_user_id": None,
            "assigned_to_name": None,
            "assigned_to_email": None,
            "assigned_by_user_id": None,
            "assigned_by_name": None,
            "updated_at": None,
        }
        enriched = {
            **conv,
            "inbox_status": state["status"],
            "priority": state["priority"],
            "assigned_to_user_id": state["assigned_to_user_id"],
            "assigned_to_name": state["assigned_to_name"],
            "assigned_to_email": state["assigned_to_email"],
            "assigned_by_user_id": state["assigned_by_user_id"],
            "assigned_by_name": state["assigned_by_name"],
            "customer_id": state.get("customer_id"),
            "customer_name": state.get("customer_name"),
            "tags": tags_by_conv.get(conv_id, []),
            "internal_notes_count": int(note_counts.get(conv_id, 0)),
        }

        if tag_id_filter is not None and not any(t["id"] == tag_id_filter for t in enriched["tags"]):
            continue

        unread_count = int(enriched.get("unread_count") or 0)
        if read_state == "unread" and unread_count <= 0:
            continue
        if read_state == "read" and unread_count > 0:
            continue
        if assigned_filter == "assigned" and not enriched["assigned_to_user_id"]:
            continue
        if assigned_filter == "unassigned" and enriched["assigned_to_user_id"]:
            continue
        if assigned_to_id is not None and enriched["assigned_to_user_id"] != assigned_to_id:
            continue
        if status_filter and enriched["inbox_status"] != status_filter:
            continue
        if priority_filter and enriched["priority"] != priority_filter:
            continue
        if search_q:
            haystack = " ".join(
                [
                    str(enriched.get("name") or ""),
                    str((enriched.get("last_message") or {}).get("content") or ""),
                    str(enriched.get("assigned_to_name") or ""),
                ]
            ).lower()
            if search_q not in haystack:
                continue

        items.append(enriched)

    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "total": len(items),
        "conversations": items,
    }), 200


@workspace_ops_bp.route(
    "/<int:workspace_id>/conversations/<int:conversation_id>/state",
    methods=["PATCH", "PUT"],
)
@jwt_required()
def update_conversation_state(workspace_id, conversation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.inbox.manage"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    conv, conv_err = _get_workspace_conversation(workspace.id, conversation_id)
    if conv_err:
        return conv_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    state = WorkspaceConversationState.query.filter_by(conversation_id=conv.id).first()
    if not state:
        state = WorkspaceConversationState(
            workspace_id=workspace.id,
            conversation_id=conv.id,
            status="open",
            priority="medium",
        )
        db.session.add(state)

    changed_details = []
    notify_user_id = None

    if "status" in data:
        new_status = str(data.get("status") or "").strip().lower()
        if new_status not in INBOX_STATUSES:
            return jsonify({"success": False, "message": "Invalid conversation status"}), 400
        if state.status != new_status:
            changed_details.append(f"status {state.status} -> {new_status}")
            state.status = new_status
            now_ts = datetime.now(timezone.utc)
            if new_status in ("resolved", "closed"):
                state.resolved_at = now_ts
                if state.first_response_at is None:
                    state.first_response_at = now_ts
            else:
                # Reopened conversation clears resolved_at
                state.resolved_at = None

    if "priority" in data:
        new_priority = str(data.get("priority") or "").strip().lower()
        if new_priority not in INBOX_PRIORITIES:
            return jsonify({"success": False, "message": "Invalid conversation priority"}), 400
        if state.priority != new_priority:
            changed_details.append(f"priority {state.priority} -> {new_priority}")
            state.priority = new_priority

    if "assigned_to_user_id" in data:
        raw_assignee = data.get("assigned_to_user_id")
        if raw_assignee in (None, ""):
            if state.assigned_to_user_id is not None:
                changed_details.append("unassigned conversation")
            state.assigned_to_user_id = None
            state.assigned_by_user_id = user.id
        else:
            try:
                assignee_id = int(raw_assignee)
            except (ValueError, TypeError):
                return jsonify({"success": False, "message": "Invalid assigned_to_user_id"}), 400
            _ws, _m, a_err, _as = get_workspace_membership(workspace.id, assignee_id)
            if a_err:
                return jsonify({"success": False, "message": "Assignee must be an active member of this workspace"}), 403
            if state.assigned_to_user_id != assignee_id:
                assignee_user = db.session.get(User, assignee_id)
                label = assignee_user.full_name if assignee_user else f"User {assignee_id}"
                changed_details.append(f"assigned #{conv.name or conv.id} to {label}")
                notify_user_id = assignee_id
            state.assigned_to_user_id = assignee_id
            state.assigned_by_user_id = user.id

    state.updated_at = datetime.now(timezone.utc)

    if changed_details:
        record_workspace_activity(
            workspace.id,
            action="conversation.assigned" if notify_user_id else "conversation.updated",
            actor_id=user.id,
            target_user_id=notify_user_id,
            details="; ".join(changed_details),
        )

    db.session.commit()

    if notify_user_id and notify_user_id != user.id:
        _emit_workspace_notification(notify_user_id, {
            "type": "conversation_assigned",
            "workspace_id": workspace.id,
            "conversation_id": conv.id,
            "conversation_name": conv.name or f"Channel #{conv.id}",
            "assigned_by_name": user.full_name,
        })

    return jsonify({
        "success": True,
        "message": "Conversation inbox state updated",
        "state": state.to_dict(),
    }), 200


# ---------------------------------------------------------------------------
# 2. Internal Notes (STRICTLY private to workspace members)
# ---------------------------------------------------------------------------

@workspace_ops_bp.route(
    "/<int:workspace_id>/conversations/<int:conversation_id>/notes",
    methods=["GET"],
)
@jwt_required()
def list_internal_notes(workspace_id, conversation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.notes.read"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    conv, conv_err = _get_workspace_conversation(workspace.id, conversation_id)
    if conv_err:
        return conv_err

    notes = (
        WorkspaceInternalNote.query.filter_by(
            workspace_id=workspace.id,
            conversation_id=conv.id,
        )
        .order_by(WorkspaceInternalNote.created_at.desc(), WorkspaceInternalNote.id.desc())
        .all()
    )
    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "conversation_id": conv.id,
        "total": len(notes),
        "notes": [n.to_dict() for n in notes],
    }), 200


@workspace_ops_bp.route(
    "/<int:workspace_id>/conversations/<int:conversation_id>/notes",
    methods=["POST"],
)
@jwt_required()
def create_internal_note(workspace_id, conversation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.notes.write"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    conv, conv_err = _get_workspace_conversation(workspace.id, conversation_id)
    if conv_err:
        return conv_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    content = data.get("content")
    if not isinstance(content, str) or not content.strip():
        return jsonify({"success": False, "message": "Note content is required"}), 400
    content = content.strip()[:4000]

    note = WorkspaceInternalNote(
        workspace_id=workspace.id,
        conversation_id=conv.id,
        author_id=user.id,
        content=content,
    )
    db.session.add(note)
    record_workspace_activity(
        workspace.id,
        action="note.created",
        actor_id=user.id,
        details=f"Added internal note on #{conv.name or conv.id}",
    )
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Internal note added",
        "note": note.to_dict(),
    }), 201


@workspace_ops_bp.route(
    "/<int:workspace_id>/notes/<int:note_id>",
    methods=["PATCH", "PUT"],
)
@jwt_required()
def update_internal_note(workspace_id, note_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.notes.write"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    note = db.session.get(WorkspaceInternalNote, note_id)
    if not note or note.workspace_id != workspace.id:
        return jsonify({"success": False, "message": "Internal note not found"}), 404

    if note.author_id != user.id and membership.role not in ("owner", "admin", "manager"):
        return jsonify({"success": False, "message": "Only the author or a manager can edit this note"}), 403

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    content = data.get("content")
    if not isinstance(content, str) or not content.strip():
        return jsonify({"success": False, "message": "Note content cannot be empty"}), 400

    note.content = content.strip()[:4000]
    note.updated_at = datetime.now(timezone.utc)
    record_workspace_activity(
        workspace.id,
        action="note.updated",
        actor_id=user.id,
        details=f"Edited internal note #{note.id}",
    )
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Internal note updated",
        "note": note.to_dict(),
    }), 200


@workspace_ops_bp.route(
    "/<int:workspace_id>/notes/<int:note_id>",
    methods=["DELETE"],
)
@jwt_required()
def delete_internal_note(workspace_id, note_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.notes.write"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    note = db.session.get(WorkspaceInternalNote, note_id)
    if not note or note.workspace_id != workspace.id:
        return jsonify({"success": False, "message": "Internal note not found"}), 404

    if note.author_id != user.id and membership.role not in ("owner", "admin", "manager"):
        return jsonify({"success": False, "message": "Only the author or a manager can delete this note"}), 403

    note_id_copy = note.id
    db.session.delete(note)
    record_workspace_activity(
        workspace.id,
        action="note.deleted",
        actor_id=user.id,
        details=f"Deleted internal note #{note_id_copy}",
    )
    db.session.commit()

    return jsonify({"success": True, "message": "Internal note deleted"}), 200


# ---------------------------------------------------------------------------
# 3. Approval Workflow
# ---------------------------------------------------------------------------

@workspace_ops_bp.route("/<int:workspace_id>/approvals", methods=["GET"])
@jwt_required()
def list_approvals(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.approvals.read"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    status_filter = (request.args.get("status") or "").strip().lower()
    search_q = (request.args.get("q") or "").strip().lower()
    mine_only = (request.args.get("mine") or "").strip().lower() in {"1", "true", "yes"}

    query = WorkspaceApproval.query.filter_by(workspace_id=workspace.id)
    if status_filter:
        if status_filter not in APPROVAL_STATUSES:
            return jsonify({"success": False, "message": "Invalid approval status filter"}), 400
        query = query.filter(WorkspaceApproval.status == status_filter)
    if mine_only:
        query = query.filter(
            db.or_(
                WorkspaceApproval.approver_id == user.id,
                WorkspaceApproval.requested_by_id == user.id,
            )
        )

    rows = query.order_by(WorkspaceApproval.created_at.desc(), WorkspaceApproval.id.desc()).limit(200).all()
    if search_q:
        rows = [
            row
            for row in rows
            if search_q in f"{row.title} {row.description or ''}".lower()
        ]

    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "total": len(rows),
        "approvals": [row.to_dict(include_history=True) for row in rows],
    }), 200


@workspace_ops_bp.route("/<int:workspace_id>/approvals", methods=["POST"])
@jwt_required()
def create_approval(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.approvals.create"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        return jsonify({"success": False, "message": "Approval title is required"}), 400
    title = title.strip()[:200]

    description = data.get("description")
    if description is not None:
        if not isinstance(description, str):
            return jsonify({"success": False, "message": "description must be a string"}), 400
        description = description.strip()[:4000] or None

    conversation_id = data.get("conversation_id")
    if conversation_id not in (None, ""):
        try:
            conversation_id = int(conversation_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid conversation_id"}), 400
        _conv, conv_err = _get_workspace_conversation(workspace.id, conversation_id)
        if conv_err:
            return conv_err
    else:
        conversation_id = None

    task_id = data.get("task_id")
    if task_id not in (None, ""):
        try:
            task_id = int(task_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid task_id"}), 400
        task = db.session.get(Task, task_id)
        if not task or task.workspace_id != workspace.id:
            return jsonify({"success": False, "message": "Task not found in this workspace"}), 404
    else:
        task_id = None

    approver_id = data.get("approver_id")
    if approver_id not in (None, ""):
        try:
            approver_id = int(approver_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid approver_id"}), 400
        _ws, _m, a_err, _as = get_workspace_membership(workspace.id, approver_id)
        if a_err:
            return jsonify({"success": False, "message": "Approver must be an active member of this workspace"}), 403
    else:
        approver_id = None

    approval = WorkspaceApproval(
        workspace_id=workspace.id,
        conversation_id=conversation_id,
        task_id=task_id,
        title=title,
        description=description,
        status="pending",
        requested_by_id=user.id,
        approver_id=approver_id,
    )
    db.session.add(approval)
    db.session.flush()

    db.session.add(
        WorkspaceApprovalHistory(
            approval_id=approval.id,
            actor_id=user.id,
            action="created",
            comment=description,
        )
    )
    record_workspace_activity(
        workspace.id,
        action="approval.created",
        actor_id=user.id,
        target_user_id=approver_id,
        details=f"Requested approval: {title}",
    )
    db.session.commit()

    if approver_id and approver_id != user.id:
        _emit_workspace_notification(approver_id, {
            "type": "approval_requested",
            "workspace_id": workspace.id,
            "approval_id": approval.id,
            "title": title,
            "requested_by_name": user.full_name,
        })

    return jsonify({
        "success": True,
        "message": "Approval request created",
        "approval": approval.to_dict(include_history=True),
    }), 201


@workspace_ops_bp.route(
    "/<int:workspace_id>/approvals/<int:approval_id>/decision",
    methods=["POST"],
)
@jwt_required()
def decide_approval(workspace_id, approval_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, membership, err_msg, status_code = get_workspace_membership(
        workspace_id, user.id
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    approval = db.session.get(WorkspaceApproval, approval_id)
    if not approval or approval.workspace_id != workspace.id:
        return jsonify({"success": False, "message": "Approval request not found"}), 404

    if approval.status != "pending":
        return jsonify({"success": False, "message": f"Approval request is already {approval.status}"}), 409

    can_decide = (
        approval.approver_id == user.id
        or has_workspace_permission(membership.role, "workspace.approvals.decide", workspace=workspace)
    )
    if not can_decide:
        return jsonify({"success": False, "message": "You do not have permission to decide this approval"}), 403

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    decision = str(data.get("decision") or "").strip().lower()
    if decision not in ("approved", "rejected"):
        return jsonify({"success": False, "message": "decision must be 'approved' or 'rejected'"}), 400

    comment = data.get("comment")
    if comment is not None:
        if not isinstance(comment, str):
            return jsonify({"success": False, "message": "comment must be a string"}), 400
        comment = comment.strip()[:2000] or None

    now = datetime.now(timezone.utc)
    approval.status = decision
    approval.decision_comment = comment
    approval.decided_by_id = user.id
    approval.decided_at = now
    approval.updated_at = now

    db.session.add(
        WorkspaceApprovalHistory(
            approval_id=approval.id,
            actor_id=user.id,
            action=decision,
            comment=comment,
        )
    )
    record_workspace_activity(
        workspace.id,
        action=f"approval.{decision}",
        actor_id=user.id,
        target_user_id=approval.requested_by_id,
        details=f"{decision.capitalize()} request: {approval.title}" + (f" ({comment})" if comment else ""),
    )
    db.session.commit()

    if approval.requested_by_id and approval.requested_by_id != user.id:
        _emit_workspace_notification(approval.requested_by_id, {
            "type": f"approval_{decision}",
            "workspace_id": workspace.id,
            "approval_id": approval.id,
            "title": approval.title,
            "decided_by_name": user.full_name,
        })

    return jsonify({
        "success": True,
        "message": f"Approval request {decision}",
        "approval": approval.to_dict(include_history=True),
    }), 200
