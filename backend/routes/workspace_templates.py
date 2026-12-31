from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from extensions import db
from models import User, WorkspaceResponseTemplate
from services.rbac_service import require_workspace_permission
from services.workspace_service import record_workspace_activity

workspace_templates_bp = Blueprint("workspace_templates", __name__, url_prefix="/api/workspaces")


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({"success": False, "message": "Invalid authentication token"}), 401)
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({"success": False, "message": "User account is unavailable or inactive"}), 403)
    return user, None


@workspace_templates_bp.route("/<int:workspace_id>/templates", methods=["GET"])
@jwt_required()
def list_templates(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.templates.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    q = (request.args.get("q") or "").strip().lower()
    category = (request.args.get("category") or "").strip()

    query = WorkspaceResponseTemplate.query.filter_by(workspace_id=ws.id)
    if category:
        query = query.filter(db.func.lower(WorkspaceResponseTemplate.category) == category.lower())
    rows = query.order_by(WorkspaceResponseTemplate.category.asc(), WorkspaceResponseTemplate.title.asc()).all()
    if q:
        rows = [
            r
            for r in rows
            if q in f"{r.title} {r.body} {r.shortcut or ''} {r.category}".lower()
        ]
    categories = sorted({r.category for r in WorkspaceResponseTemplate.query.filter_by(workspace_id=ws.id).all()})

    return jsonify({
        "success": True,
        "workspace_id": ws.id,
        "categories": categories,
        "templates": [r.to_dict() for r in rows],
    }), 200


@workspace_templates_bp.route("/<int:workspace_id>/templates", methods=["POST"])
@jwt_required()
def create_template(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.templates.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    title = str(data.get("title") or "").strip()[:120]
    body = str(data.get("body") or "").strip()[:4000]
    category = str(data.get("category") or "General").strip()[:60] or "General"
    shortcut = str(data.get("shortcut") or "").strip()[:40] or None

    if len(title) < 2:
        return jsonify({"success": False, "message": "Template title must be at least 2 characters."}), 400
    if not body:
        return jsonify({"success": False, "message": "Template body is required."}), 400

    tpl = WorkspaceResponseTemplate(
        workspace_id=ws.id,
        title=title,
        category=category,
        shortcut=shortcut,
        body=body,
        created_by_id=user.id,
    )
    db.session.add(tpl)
    record_workspace_activity(ws.id, action="template.created", actor_id=user.id, details=f"Created template: {title}")
    db.session.commit()
    return jsonify({"success": True, "template": tpl.to_dict()}), 201


@workspace_templates_bp.route("/<int:workspace_id>/templates/<int:template_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_template(workspace_id, template_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.templates.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    tpl = WorkspaceResponseTemplate.query.filter_by(id=template_id, workspace_id=ws.id).first()
    if not tpl:
        return jsonify({"success": False, "message": "Template not found."}), 404

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    if "title" in data:
        title = str(data.get("title") or "").strip()[:120]
        if len(title) < 2:
            return jsonify({"success": False, "message": "Template title must be at least 2 characters."}), 400
        tpl.title = title
    if "body" in data:
        body = str(data.get("body") or "").strip()[:4000]
        if not body:
            return jsonify({"success": False, "message": "Template body cannot be empty."}), 400
        tpl.body = body
    if "category" in data:
        tpl.category = str(data.get("category") or "General").strip()[:60] or "General"
    if "shortcut" in data:
        tpl.shortcut = str(data.get("shortcut") or "").strip()[:40] or None

    tpl.updated_at = datetime.now(timezone.utc)
    record_workspace_activity(ws.id, action="template.updated", actor_id=user.id, details=f"Updated template: {tpl.title}")
    db.session.commit()
    return jsonify({"success": True, "template": tpl.to_dict()}), 200


@workspace_templates_bp.route("/<int:workspace_id>/templates/<int:template_id>", methods=["DELETE"])
@jwt_required()
def delete_template(workspace_id, template_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.templates.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    tpl = WorkspaceResponseTemplate.query.filter_by(id=template_id, workspace_id=ws.id).first()
    if not tpl:
        return jsonify({"success": False, "message": "Template not found."}), 404

    title_copy = tpl.title
    db.session.delete(tpl)
    record_workspace_activity(ws.id, action="template.deleted", actor_id=user.id, details=f"Deleted template: {title_copy}")
    db.session.commit()
    return jsonify({"success": True, "message": "Template deleted."}), 200
