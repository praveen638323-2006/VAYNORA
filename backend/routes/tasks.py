from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import or_

from extensions import db, socketio
from models import Message, Task, User, WorkspaceMember
from models.task import TASK_PRIORITIES, TASK_STATUSES
from services.rbac_service import get_workspace_membership, verify_conversation_access
from services.workspace_service import record_workspace_activity

tasks_bp = Blueprint("tasks", __name__, url_prefix="/api/tasks")


def _get_json_dict():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


def _get_active_user_id():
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
    return user_id, None


def _parse_iso_datetime(value):
    if value in (None, ""):
        return None, None
    if not isinstance(value, str):
        return None, "due_at must be an ISO-8601 datetime string"
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc), None
    except ValueError:
        return None, "Invalid due_at datetime format"


def _can_view_task(task, user_id):
    if task.created_by == user_id or task.assigned_to_user_id == user_id:
        return True
    if task.workspace_id is not None:
        _ws, membership, err, _status = get_workspace_membership(task.workspace_id, user_id)
        return err is None and membership is not None
    return False


def _can_delete_task(task, user_id):
    if task.created_by == user_id:
        return True
    if task.workspace_id is not None:
        _ws, membership, err, _status = get_workspace_membership(task.workspace_id, user_id)
        if err is None and membership and membership.role in ("owner", "admin", "manager"):
            return True
    return False


@tasks_bp.route("/", methods=["GET"])
@jwt_required()
def list_tasks():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    status_filter = (request.args.get("status") or "").strip().lower()
    priority_filter = (request.args.get("priority") or "").strip().lower()
    workspace_id_raw = request.args.get("workspace_id")
    conversation_id_raw = request.args.get("conversation_id")
    message_id_raw = request.args.get("message_id")
    assigned_to_me = (request.args.get("assigned_to_me") or "").strip().lower() in {"1", "true", "yes"}

    query = Task.query

    if workspace_id_raw not in (None, ""):
        try:
            workspace_id = int(workspace_id_raw)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid workspace_id"}), 400
        _ws, _membership, ws_err, ws_status = get_workspace_membership(workspace_id, user_id)
        if ws_err:
            return jsonify({"success": False, "message": ws_err}), ws_status
        query = query.filter(Task.workspace_id == workspace_id)
    else:
        member_ws_ids = [
            row.workspace_id
            for row in WorkspaceMember.query.filter_by(user_id=user_id, status="active").all()
        ]
        if member_ws_ids:
            query = query.filter(
                or_(
                    Task.created_by == user_id,
                    Task.assigned_to_user_id == user_id,
                    Task.workspace_id.in_(member_ws_ids),
                )
            )
        else:
            query = query.filter(
                or_(Task.created_by == user_id, Task.assigned_to_user_id == user_id)
            )

    if status_filter:
        if status_filter not in TASK_STATUSES:
            return jsonify({"success": False, "message": "Invalid task status filter"}), 400
        query = query.filter(Task.status == status_filter)

    if priority_filter:
        if priority_filter not in TASK_PRIORITIES:
            return jsonify({"success": False, "message": "Invalid task priority filter"}), 400
        query = query.filter(Task.priority == priority_filter)

    if conversation_id_raw not in (None, ""):
        try:
            conv_id = int(conversation_id_raw)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid conversation_id"}), 400
        _conv, _mem, c_err, c_status = verify_conversation_access(conv_id, user_id)
        if c_err:
            return jsonify({"success": False, "message": c_err}), c_status
        query = query.filter(Task.conversation_id == conv_id)

    if message_id_raw not in (None, ""):
        try:
            msg_id = int(message_id_raw)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid message_id"}), 400
        query = query.filter(Task.message_id == msg_id)

    if assigned_to_me:
        query = query.filter(Task.assigned_to_user_id == user_id)

    assigned_to_raw = (request.args.get("assigned_to_user_id") or "").strip()
    if assigned_to_raw:
        try:
            query = query.filter(Task.assigned_to_user_id == int(assigned_to_raw))
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid assigned_to_user_id filter"}), 400

    search_q = (request.args.get("q") or "").strip().lower()

    tasks = query.order_by(Task.created_at.desc(), Task.id.desc()).limit(200).all()
    if search_q:
        tasks = [
            t
            for t in tasks
            if search_q in f"{t.title} {t.description or ''}".lower()
        ]
    return jsonify({
        "success": True,
        "total": len(tasks),
        "tasks": [t.to_dict() for t in tasks],
    }), 200


@tasks_bp.route("/", methods=["POST"])
@jwt_required()
def create_task():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        return jsonify({"success": False, "message": "Task title is required"}), 400
    title = title.strip()[:200]

    description = data.get("description")
    if description is not None:
        if not isinstance(description, str):
            return jsonify({"success": False, "message": "description must be a string"}), 400
        description = description.strip()[:5000] or None

    priority = str(data.get("priority") or "medium").strip().lower()
    if priority not in TASK_PRIORITIES:
        return jsonify({"success": False, "message": "Invalid priority"}), 400

    status = str(data.get("status") or "todo").strip().lower()
    if status not in TASK_STATUSES:
        return jsonify({"success": False, "message": "Invalid status"}), 400

    source_type = str(data.get("source_type") or "manual").strip().lower()[:30]
    if source_type not in ("manual", "message", "knowledge", "workspace"):
        source_type = "manual"

    due_at, due_err = _parse_iso_datetime(data.get("due_at"))
    if due_err:
        return jsonify({"success": False, "message": due_err}), 400

    workspace_id = data.get("workspace_id")
    if workspace_id is not None:
        try:
            workspace_id = int(workspace_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid workspace_id"}), 400
        _ws, _mem, ws_err, ws_status = get_workspace_membership(workspace_id, user_id)
        if ws_err:
            return jsonify({"success": False, "message": ws_err}), ws_status

    conversation_id = data.get("conversation_id")
    if conversation_id is not None:
        try:
            conversation_id = int(conversation_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid conversation_id"}), 400
        _conv, _mem, c_err, c_status = verify_conversation_access(conversation_id, user_id)
        if c_err:
            return jsonify({"success": False, "message": c_err}), c_status

    message_id = data.get("message_id")
    if message_id is not None:
        try:
            message_id = int(message_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid message_id"}), 400
        msg = db.session.get(Message, message_id)
        if not msg:
            return jsonify({"success": False, "message": "Message not found"}), 404
        _conv, _mem, c_err, c_status = verify_conversation_access(msg.conversation_id, user_id)
        if c_err:
            return jsonify({"success": False, "message": c_err}), c_status
        if conversation_id is None:
            conversation_id = msg.conversation_id
        elif conversation_id != msg.conversation_id:
            return jsonify({"success": False, "message": "Message does not belong to conversation"}), 400
        if source_type == "manual":
            source_type = "message"

    assigned_to_user_id = data.get("assigned_to_user_id")
    if assigned_to_user_id is not None:
        try:
            assigned_to_user_id = int(assigned_to_user_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid assigned_to_user_id"}), 400
        assignee = db.session.get(User, assigned_to_user_id)
        if not assignee or not assignee.is_active:
            return jsonify({"success": False, "message": "Assignee user not found or inactive"}), 404
        if workspace_id is not None:
            _w, _m, a_err, _as = get_workspace_membership(workspace_id, assigned_to_user_id)
            if a_err:
                return jsonify({"success": False, "message": "Assignee must belong to this workspace"}), 403
        elif assigned_to_user_id != user_id:
            return jsonify({
                "success": False,
                "message": "Personal tasks can only be assigned to yourself",
            }), 403

    task = Task(
        title=title,
        description=description,
        priority=priority,
        status=status,
        source_type=source_type,
        due_at=due_at,
        completed_at=datetime.now(timezone.utc) if status == "done" else None,
        created_by=user_id,
        assigned_to_user_id=assigned_to_user_id if assigned_to_user_id is not None else user_id,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
        message_id=message_id,
    )
    db.session.add(task)
    if workspace_id is not None:
        record_workspace_activity(
            workspace_id,
            action="task.created",
            actor_id=user_id,
            target_user_id=task.assigned_to_user_id,
            details=f"Created task: {task.title}",
        )
    db.session.commit()

    if workspace_id is not None and task.assigned_to_user_id and task.assigned_to_user_id != user_id:
        try:
            socketio.emit(
                "workspace_notification",
                {
                    "type": "task_assigned",
                    "workspace_id": workspace_id,
                    "task_id": task.id,
                    "title": task.title,
                },
                room=f"user:{task.assigned_to_user_id}",
            )
        except Exception:
            pass

    return jsonify({
        "success": True,
        "message": "Task created successfully",
        "task": task.to_dict(),
    }), 201


@tasks_bp.route("/<int:task_id>", methods=["GET"])
@jwt_required()
def get_task(task_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    task = db.session.get(Task, task_id)
    if not task:
        return jsonify({"success": False, "message": "Task not found"}), 404
    if not _can_view_task(task, user_id):
        return jsonify({"success": False, "message": "Not authorized to view this task"}), 403

    return jsonify({"success": True, "task": task.to_dict()}), 200


@tasks_bp.route("/<int:task_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_task(task_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    task = db.session.get(Task, task_id)
    if not task:
        return jsonify({"success": False, "message": "Task not found"}), 404
    if not _can_view_task(task, user_id):
        return jsonify({"success": False, "message": "Not authorized to update this task"}), 403

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    if "title" in data:
        if not isinstance(data["title"], str) or not data["title"].strip():
            return jsonify({"success": False, "message": "Task title cannot be empty"}), 400
        task.title = data["title"].strip()[:200]

    if "description" in data:
        if data["description"] is None:
            task.description = None
        elif isinstance(data["description"], str):
            task.description = data["description"].strip()[:5000] or None
        else:
            return jsonify({"success": False, "message": "description must be a string"}), 400

    if "priority" in data:
        priority = str(data["priority"] or "").strip().lower()
        if priority not in TASK_PRIORITIES:
            return jsonify({"success": False, "message": "Invalid priority"}), 400
        task.priority = priority

    if "status" in data:
        new_status = str(data["status"] or "").strip().lower()
        if new_status not in TASK_STATUSES:
            return jsonify({"success": False, "message": "Invalid status"}), 400
        task.status = new_status
        task.completed_at = datetime.now(timezone.utc) if new_status == "done" else None

    if "due_at" in data:
        due_at, due_err = _parse_iso_datetime(data.get("due_at"))
        if due_err:
            return jsonify({"success": False, "message": due_err}), 400
        task.due_at = due_at

    prev_assignee = task.assigned_to_user_id
    if "assigned_to_user_id" in data:
        raw_assignee = data.get("assigned_to_user_id")
        if raw_assignee is None:
            task.assigned_to_user_id = None
        else:
            try:
                assignee_id = int(raw_assignee)
            except (ValueError, TypeError):
                return jsonify({"success": False, "message": "Invalid assigned_to_user_id"}), 400
            if task.workspace_id is not None:
                _w, _m, a_err, _as = get_workspace_membership(task.workspace_id, assignee_id)
                if a_err:
                    return jsonify({"success": False, "message": "Assignee must belong to this workspace"}), 403
            elif assignee_id != user_id:
                return jsonify({
                    "success": False,
                    "message": "Personal tasks can only be assigned to yourself",
                }), 403
            task.assigned_to_user_id = assignee_id

    if task.workspace_id is not None:
        record_workspace_activity(
            task.workspace_id,
            action="task.updated",
            actor_id=user_id,
            target_user_id=task.assigned_to_user_id,
            details=f"Updated task: {task.title} ({task.status})",
        )
    db.session.commit()

    if (
        task.workspace_id is not None
        and task.assigned_to_user_id
        and task.assigned_to_user_id != prev_assignee
        and task.assigned_to_user_id != user_id
    ):
        try:
            socketio.emit(
                "workspace_notification",
                {
                    "type": "task_assigned",
                    "workspace_id": task.workspace_id,
                    "task_id": task.id,
                    "title": task.title,
                },
                room=f"user:{task.assigned_to_user_id}",
            )
        except Exception:
            pass

    return jsonify({
        "success": True,
        "message": "Task updated successfully",
        "task": task.to_dict(),
    }), 200


@tasks_bp.route("/<int:task_id>", methods=["DELETE"])
@jwt_required()
def delete_task(task_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    task = db.session.get(Task, task_id)
    if not task:
        return jsonify({"success": False, "message": "Task not found"}), 404
    if not _can_delete_task(task, user_id):
        return jsonify({"success": False, "message": "Not authorized to delete this task"}), 403

    if task.workspace_id is not None:
        record_workspace_activity(
            task.workspace_id,
            action="task.deleted",
            actor_id=user_id,
            details=f"Deleted task: {task.title}",
        )
    db.session.delete(task)
    db.session.commit()
    return jsonify({"success": True, "message": "Task deleted successfully"}), 200
