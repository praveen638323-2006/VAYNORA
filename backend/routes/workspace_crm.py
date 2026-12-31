from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from extensions import db
from models import (
    Conversation,
    User,
    WorkspaceConversationState,
    WorkspaceConversationTag,
    WorkspaceCustomer,
    WorkspaceMember,
    WorkspaceTag,
)
from models.workspace_crm import (
    AVAILABILITY_STATUSES,
    CUSTOMER_PRIORITIES,
    CUSTOMER_STATUSES,
)
from services.rbac_service import require_workspace_permission
from services.workspace_service import record_workspace_activity

workspace_crm_bp = Blueprint("workspace_crm", __name__, url_prefix="/api/workspaces")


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


def _get_ws_conversation(workspace_id, conversation_id):
    conv = db.session.get(Conversation, conversation_id)
    if not conv or conv.workspace_id != workspace_id:
        return None, (
            jsonify({"success": False, "message": "Conversation not found in this workspace"}),
            404,
        )
    return conv, None


# ---------------------------------------------------------------------------
# 1. Customer CRM Profiles & Interaction History
# ---------------------------------------------------------------------------

@workspace_crm_bp.route("/<int:workspace_id>/customers", methods=["GET"])
@jwt_required()
def list_customers(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    q = (request.args.get("q") or "").strip().lower()
    status_filter = (request.args.get("status") or "").strip().lower()
    priority_filter = (request.args.get("priority") or "").strip().lower()

    query = WorkspaceCustomer.query.filter_by(workspace_id=ws.id)
    if status_filter:
        if status_filter not in CUSTOMER_STATUSES:
            return jsonify({"success": False, "message": "Invalid customer status filter"}), 400
        query = query.filter(WorkspaceCustomer.status == status_filter)
    if priority_filter:
        if priority_filter not in CUSTOMER_PRIORITIES:
            return jsonify({"success": False, "message": "Invalid customer priority filter"}), 400
        query = query.filter(WorkspaceCustomer.priority == priority_filter)

    rows = query.order_by(WorkspaceCustomer.updated_at.desc(), WorkspaceCustomer.id.desc()).limit(200).all()
    if q:
        rows = [
            r
            for r in rows
            if q in f"{r.full_name} {r.email or ''} {r.company or ''} {r.phone or ''}".lower()
        ]

    # Attach linked conversation count
    counts = dict(
        db.session.query(
            WorkspaceConversationState.customer_id,
            db.func.count(WorkspaceConversationState.id),
        )
        .filter(
            WorkspaceConversationState.workspace_id == ws.id,
            WorkspaceConversationState.customer_id.isnot(None),
        )
        .group_by(WorkspaceConversationState.customer_id)
        .all()
    )

    payload = []
    for r in rows:
        item = r.to_dict()
        item["conversation_count"] = int(counts.get(r.id, 0))
        payload.append(item)

    return jsonify({
        "success": True,
        "workspace_id": ws.id,
        "total": len(payload),
        "customers": payload,
    }), 200


@workspace_crm_bp.route("/<int:workspace_id>/customers", methods=["POST"])
@jwt_required()
def create_customer(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    full_name = str(data.get("full_name") or "").strip()[:140]
    if len(full_name) < 2:
        return jsonify({"success": False, "message": "Customer name is required (min 2 chars)."}), 400

    status = str(data.get("status") or "active").strip().lower()
    if status not in CUSTOMER_STATUSES:
        return jsonify({"success": False, "message": "Invalid customer status."}), 400
    priority = str(data.get("priority") or "medium").strip().lower()
    if priority not in CUSTOMER_PRIORITIES:
        return jsonify({"success": False, "message": "Invalid customer priority."}), 400

    customer = WorkspaceCustomer(
        workspace_id=ws.id,
        full_name=full_name,
        email=str(data.get("email") or "").strip()[:140] or None,
        phone=str(data.get("phone") or "").strip()[:40] or None,
        company=str(data.get("company") or "").strip()[:140] or None,
        notes=str(data.get("notes") or "").strip()[:5000] or None,
        status=status,
        priority=priority,
        created_by_id=user.id,
    )
    db.session.add(customer)
    record_workspace_activity(
        ws.id,
        action="customer.created",
        actor_id=user.id,
        details=f"Added customer profile: {full_name}",
    )
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Customer profile created.",
        "customer": customer.to_dict(),
    }), 201


@workspace_crm_bp.route("/<int:workspace_id>/customers/<int:customer_id>", methods=["GET"])
@jwt_required()
def get_customer_detail(workspace_id, customer_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    customer = WorkspaceCustomer.query.filter_by(id=customer_id, workspace_id=ws.id).first()
    if not customer:
        return jsonify({"success": False, "message": "Customer not found in this workspace."}), 404

    states = WorkspaceConversationState.query.filter_by(
        workspace_id=ws.id, customer_id=customer.id
    ).all()
    history = []
    for st in states:
        conv = st.conversation
        if not conv:
            continue
        history.append({
            "conversation_id": conv.id,
            "name": conv.name or f"Channel #{conv.id}",
            "status": st.status,
            "priority": st.priority,
            "assigned_to_name": st.assignee.full_name if st.assignee else None,
            "last_message_at": conv.last_message_at.isoformat() if conv.last_message_at else conv.created_at.isoformat(),
        })

    return jsonify({
        "success": True,
        "customer": customer.to_dict(),
        "conversations": history,
    }), 200


@workspace_crm_bp.route("/<int:workspace_id>/customers/<int:customer_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_customer(workspace_id, customer_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    customer = WorkspaceCustomer.query.filter_by(id=customer_id, workspace_id=ws.id).first()
    if not customer:
        return jsonify({"success": False, "message": "Customer not found in this workspace."}), 404

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    if "full_name" in data:
        name = str(data.get("full_name") or "").strip()[:140]
        if len(name) < 2:
            return jsonify({"success": False, "message": "Customer name must be at least 2 characters."}), 400
        customer.full_name = name
    for field, max_len in (("email", 140), ("phone", 40), ("company", 140), ("notes", 5000)):
        if field in data:
            val = data.get(field)
            setattr(customer, field, str(val).strip()[:max_len] or None if val is not None else None)
    if "status" in data:
        st = str(data.get("status") or "").strip().lower()
        if st not in CUSTOMER_STATUSES:
            return jsonify({"success": False, "message": "Invalid customer status."}), 400
        customer.status = st
    if "priority" in data:
        pr = str(data.get("priority") or "").strip().lower()
        if pr not in CUSTOMER_PRIORITIES:
            return jsonify({"success": False, "message": "Invalid customer priority."}), 400
        customer.priority = pr

    customer.updated_at = datetime.now(timezone.utc)
    record_workspace_activity(
        ws.id,
        action="customer.updated",
        actor_id=user.id,
        details=f"Updated customer profile: {customer.full_name}",
    )
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Customer updated.",
        "customer": customer.to_dict(),
    }), 200


@workspace_crm_bp.route("/<int:workspace_id>/customers/<int:customer_id>", methods=["DELETE"])
@jwt_required()
def delete_customer(workspace_id, customer_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.tags.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    customer = WorkspaceCustomer.query.filter_by(id=customer_id, workspace_id=ws.id).first()
    if not customer:
        return jsonify({"success": False, "message": "Customer not found in this workspace."}), 404

    WorkspaceConversationState.query.filter_by(
        workspace_id=ws.id, customer_id=customer.id
    ).update({"customer_id": None})
    name_copy = customer.full_name
    db.session.delete(customer)
    record_workspace_activity(
        ws.id,
        action="customer.deleted",
        actor_id=user.id,
        details=f"Removed customer profile: {name_copy}",
    )
    db.session.commit()
    return jsonify({"success": True, "message": "Customer profile removed."}), 200


@workspace_crm_bp.route(
    "/<int:workspace_id>/conversations/<int:conversation_id>/customer",
    methods=["PATCH", "PUT"],
)
@jwt_required()
def link_conversation_customer(workspace_id, conversation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    conv, conv_err = _get_ws_conversation(ws.id, conversation_id)
    if conv_err:
        return conv_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    raw_cid = data.get("customer_id")
    customer = None
    if raw_cid not in (None, ""):
        try:
            cid = int(raw_cid)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid customer_id"}), 400
        customer = WorkspaceCustomer.query.filter_by(id=cid, workspace_id=ws.id).first()
        if not customer:
            return jsonify({"success": False, "message": "Customer not found in this workspace."}), 404

    state = WorkspaceConversationState.query.filter_by(conversation_id=conv.id).first()
    if not state:
        state = WorkspaceConversationState(
            workspace_id=ws.id,
            conversation_id=conv.id,
            customer_id=customer.id if customer else None,
        )
        db.session.add(state)
    else:
        state.customer_id = customer.id if customer else None

    record_workspace_activity(
        ws.id,
        action="conversation.customer_linked",
        actor_id=user.id,
        details=f"Linked #{conv.name or conv.id} to {customer.full_name}" if customer else f"Unlinked customer from #{conv.name or conv.id}",
    )
    db.session.commit()
    return jsonify({
        "success": True,
        "conversation_id": conv.id,
        "customer": customer.to_dict() if customer else None,
    }), 200


# ---------------------------------------------------------------------------
# 2. Custom Tags & Conversation Tagging
# ---------------------------------------------------------------------------

@workspace_crm_bp.route("/<int:workspace_id>/tags", methods=["GET"])
@jwt_required()
def list_tags(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    tags = WorkspaceTag.query.filter_by(workspace_id=ws.id).order_by(WorkspaceTag.name.asc()).all()
    return jsonify({"success": True, "workspace_id": ws.id, "tags": [t.to_dict() for t in tags]}), 200


@workspace_crm_bp.route("/<int:workspace_id>/tags", methods=["POST"])
@jwt_required()
def create_tag(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.tags.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    name = str(data.get("name") or "").strip()[:40]
    if len(name) < 2:
        return jsonify({"success": False, "message": "Tag name must be at least 2 characters."}), 400
    color = str(data.get("color") or "#8b5cf6").strip()[:24]

    dup = WorkspaceTag.query.filter(
        WorkspaceTag.workspace_id == ws.id,
        db.func.lower(WorkspaceTag.name) == name.lower(),
    ).first()
    if dup:
        return jsonify({"success": False, "message": "A tag with that name already exists."}), 409

    tag = WorkspaceTag(workspace_id=ws.id, name=name, color=color)
    db.session.add(tag)
    record_workspace_activity(ws.id, action="tag.created", actor_id=user.id, details=f"Created tag: {name}")
    db.session.commit()
    return jsonify({"success": True, "tag": tag.to_dict()}), 201


@workspace_crm_bp.route("/<int:workspace_id>/tags/<int:tag_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_tag(workspace_id, tag_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.tags.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    tag = WorkspaceTag.query.filter_by(id=tag_id, workspace_id=ws.id).first()
    if not tag:
        return jsonify({"success": False, "message": "Tag not found."}), 404

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400
    if "name" in data:
        name = str(data.get("name") or "").strip()[:40]
        if len(name) < 2:
            return jsonify({"success": False, "message": "Tag name must be at least 2 characters."}), 400
        dup = WorkspaceTag.query.filter(
            WorkspaceTag.workspace_id == ws.id,
            WorkspaceTag.id != tag.id,
            db.func.lower(WorkspaceTag.name) == name.lower(),
        ).first()
        if dup:
            return jsonify({"success": False, "message": "Tag name already in use."}), 409
        tag.name = name
    if "color" in data:
        tag.color = str(data.get("color") or "#8b5cf6").strip()[:24]

    db.session.commit()
    return jsonify({"success": True, "tag": tag.to_dict()}), 200


@workspace_crm_bp.route("/<int:workspace_id>/tags/<int:tag_id>", methods=["DELETE"])
@jwt_required()
def delete_tag(workspace_id, tag_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.tags.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    tag = WorkspaceTag.query.filter_by(id=tag_id, workspace_id=ws.id).first()
    if not tag:
        return jsonify({"success": False, "message": "Tag not found."}), 404

    name_copy = tag.name
    db.session.delete(tag)
    record_workspace_activity(ws.id, action="tag.deleted", actor_id=user.id, details=f"Deleted tag: {name_copy}")
    db.session.commit()
    return jsonify({"success": True, "message": "Tag deleted."}), 200


@workspace_crm_bp.route("/<int:workspace_id>/conversations/<int:conversation_id>/tags", methods=["PUT"])
@jwt_required()
def set_conversation_tags(workspace_id, conversation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.crm.manage")
    if err:
        return jsonify({"success": False, "message": err}), code

    conv, conv_err = _get_ws_conversation(ws.id, conversation_id)
    if conv_err:
        return conv_err

    data = _get_json_dict()
    if data is None or not isinstance(data.get("tag_ids"), list):
        return jsonify({"success": False, "message": "tag_ids list is required."}), 400

    try:
        requested_ids = sorted({int(tid) for tid in data["tag_ids"]})
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "Invalid tag_ids."}), 400

    valid_tags = WorkspaceTag.query.filter(
        WorkspaceTag.workspace_id == ws.id,
        WorkspaceTag.id.in_(requested_ids),
    ).all() if requested_ids else []
    if len(valid_tags) != len(requested_ids):
        return jsonify({"success": False, "message": "One or more tags do not belong to this workspace."}), 403

    WorkspaceConversationTag.query.filter_by(workspace_id=ws.id, conversation_id=conv.id).delete()
    for tag in valid_tags:
        db.session.add(
            WorkspaceConversationTag(
                workspace_id=ws.id,
                conversation_id=conv.id,
                tag_id=tag.id,
                added_by_id=user.id,
            )
        )
    record_workspace_activity(
        ws.id,
        action="conversation.tags_updated",
        actor_id=user.id,
        details=f"Updated tags on #{conv.name or conv.id}: {', '.join(t.name for t in valid_tags) or 'none'}",
    )
    db.session.commit()
    return jsonify({
        "success": True,
        "conversation_id": conv.id,
        "tags": [t.to_dict() for t in valid_tags],
    }), 200


# ---------------------------------------------------------------------------
# 3. Agent Availability Status (online | away | busy | offline)
# ---------------------------------------------------------------------------

@workspace_crm_bp.route("/<int:workspace_id>/availability", methods=["GET"])
@jwt_required()
def list_agent_availability(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.members.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    members = WorkspaceMember.query.filter_by(workspace_id=ws.id, status="active").all()
    return jsonify({
        "success": True,
        "workspace_id": ws.id,
        "agents": [
            {
                "user_id": m.user_id,
                "full_name": m.user.full_name if m.user else None,
                "role": m.role,
                "availability_status": m.availability_status or "online",
            }
            for m in members
        ],
    }), 200


@workspace_crm_bp.route("/<int:workspace_id>/availability", methods=["PATCH", "PUT"])
@jwt_required()
def update_my_availability(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    ws, membership, err, code = require_workspace_permission(workspace_id, user.id, "workspace.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    status = str(data.get("availability_status") or "").strip().lower()
    if status not in AVAILABILITY_STATUSES:
        return jsonify({
            "success": False,
            "message": f"availability_status must be one of: {', '.join(AVAILABILITY_STATUSES)}",
        }), 400

    membership.availability_status = status
    record_workspace_activity(
        ws.id,
        action="agent.availability_changed",
        actor_id=user.id,
        details=f"Set availability to {status}",
    )
    db.session.commit()
    return jsonify({
        "success": True,
        "user_id": user.id,
        "availability_status": membership.availability_status,
    }), 200
