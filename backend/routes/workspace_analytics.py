from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from extensions import db
from models import (
    Conversation,
    User,
    WorkspaceConversationState,
    WorkspaceMember,
    WorkspaceSlaPolicy,
)
from services.rbac_service import require_workspace_permission
from services.sla_service import _as_utc, compute_business_minutes, evaluate_conversation_sla
from services.workspace_service import record_workspace_activity

workspace_analytics_bp = Blueprint("workspace_analytics", __name__, url_prefix="/api/workspaces")


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({"success": False, "message": "Invalid authentication token"}), 401)
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({"success": False, "message": "User account is unavailable or inactive"}), 403)
    return user, None


def _get_or_default_policy(workspace):
    row = WorkspaceSlaPolicy.query.filter_by(workspace_id=workspace.id).first()
    if row:
        return row.to_dict()
    return {
        "workspace_id": workspace.id,
        "first_response_minutes": 60,
        "resolution_minutes": 1440,
        "business_hours_enabled": True,
        "business_start_hour": 9,
        "business_end_hour": 18,
        "business_days": "0,1,2,3,4",
        "holidays_csv": "",
        "timezone": workspace.timezone or "UTC",
        "updated_at": None,
    }


def _parse_date(raw):
    if not raw:
        return None
    raw = str(raw).strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


@workspace_analytics_bp.route("/<int:workspace_id>/sla-policy", methods=["GET"])
@jwt_required()
def get_sla_policy(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.read")
    if err:
        return jsonify({"success": False, "message": err}), code
    return jsonify({"success": True, "policy": _get_or_default_policy(ws)}), 200


@workspace_analytics_bp.route("/<int:workspace_id>/sla-policy", methods=["PUT", "PATCH"])
@jwt_required()
def update_sla_policy(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.settings.update")
    if err:
        return jsonify({"success": False, "message": err}), code

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    policy = WorkspaceSlaPolicy.query.filter_by(workspace_id=ws.id).first()
    if not policy:
        policy = WorkspaceSlaPolicy(workspace_id=ws.id, timezone=ws.timezone or "UTC")
        db.session.add(policy)

    if "first_response_minutes" in data:
        policy.first_response_minutes = max(1, min(10080, int(data["first_response_minutes"])))
    if "resolution_minutes" in data:
        policy.resolution_minutes = max(1, min(43200, int(data["resolution_minutes"])))
    if "business_hours_enabled" in data:
        policy.business_hours_enabled = bool(data["business_hours_enabled"])
    if "business_start_hour" in data:
        policy.business_start_hour = max(0, min(23, int(data["business_start_hour"])))
    if "business_end_hour" in data:
        policy.business_end_hour = max(policy.business_start_hour + 1, min(24, int(data["business_end_hour"])))
    if "business_days" in data:
        policy.business_days = str(data["business_days"] or "0,1,2,3,4").strip()[:32]
    if "holidays_csv" in data:
        policy.holidays_csv = str(data["holidays_csv"] or "").strip()[:2000]
    if "timezone" in data:
        policy.timezone = str(data["timezone"] or "UTC").strip()[:64] or "UTC"

    record_workspace_activity(ws.id, action="sla_policy.updated", actor_id=user.id, details="Updated workspace SLA policy")
    db.session.commit()
    return jsonify({"success": True, "policy": policy.to_dict()}), 200


@workspace_analytics_bp.route("/<int:workspace_id>/analytics", methods=["GET"])
@jwt_required()
def get_workspace_analytics(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    ws, _mem, err, code = require_workspace_permission(workspace_id, user.id, "workspace.read")
    if err:
        return jsonify({"success": False, "message": err}), code

    start_dt = _parse_date(request.args.get("start_date"))
    end_dt = _parse_date(request.args.get("end_date"))
    policy = _get_or_default_policy(ws)

    convs = Conversation.query.filter_by(workspace_id=ws.id).all()
    if start_dt:
        convs = [c for c in convs if _as_utc(c.created_at) >= start_dt]
    if end_dt:
        convs = [c for c in convs if _as_utc(c.created_at) <= end_dt]

    states = WorkspaceConversationState.query.filter_by(workspace_id=ws.id).all()
    state_by_conv = {s.conversation_id: s for s in states}

    now = datetime.now(timezone.utc)
    open_c = pending_c = resolved_c = overdue_c = compliant_c = 0
    frt_samples = []
    res_samples = []
    status_breakdown = {"open": 0, "pending": 0, "resolved": 0, "closed": 0}
    priority_breakdown = {"low": 0, "medium": 0, "high": 0, "urgent": 0}

    members = WorkspaceMember.query.filter_by(workspace_id=ws.id, status="active").all()
    agent_stats = {
        m.user_id: {
            "user_id": m.user_id,
            "full_name": m.user.full_name if m.user else f"User {m.user_id}",
            "role": m.role,
            "availability_status": m.availability_status or "online",
            "assigned_count": 0,
            "open_count": 0,
            "resolved_count": 0,
            "_res_samples": [],
        }
        for m in members
    }

    for conv in convs:
        st = state_by_conv.get(conv.id)
        status = st.status if st else "open"
        priority = st.priority if st else "medium"
        first_resp = st.first_response_at if st else None
        resolved_at = st.resolved_at if st else None
        assignee_id = st.assigned_to_user_id if st else None

        status_breakdown[status] = status_breakdown.get(status, 0) + 1
        priority_breakdown[priority] = priority_breakdown.get(priority, 0) + 1
        if status == "open":
            open_c += 1
        elif status == "pending":
            pending_c += 1
        elif status in ("resolved", "closed"):
            resolved_c += 1

        sla = evaluate_conversation_sla(conv.created_at, first_resp, resolved_at, policy, now=now)
        if sla["is_overdue"]:
            overdue_c += 1
        else:
            compliant_c += 1

        if first_resp:
            frt_samples.append(sla["frt_elapsed_minutes"])
        if resolved_at:
            res_min = compute_business_minutes(
                conv.created_at,
                resolved_at,
                business_hours_enabled=policy["business_hours_enabled"],
                business_start_hour=policy["business_start_hour"],
                business_end_hour=policy["business_end_hour"],
                business_days=policy["business_days"],
                holidays_csv=policy["holidays_csv"],
                tz_name=policy["timezone"],
            )
            res_samples.append(res_min)

        if assignee_id and assignee_id in agent_stats:
            ag = agent_stats[assignee_id]
            ag["assigned_count"] += 1
            if status in ("resolved", "closed"):
                ag["resolved_count"] += 1
                if resolved_at:
                    ag["_res_samples"].append(res_min)
            else:
                ag["open_count"] += 1

    total = len(convs)
    agent_workload = []
    for ag in agent_stats.values():
        samples = ag.pop("_res_samples")
        ag["avg_resolution_minutes"] = round(sum(samples) / len(samples), 1) if samples else None
        agent_workload.append(ag)

    return jsonify({
        "success": True,
        "workspace_id": ws.id,
        "analytics": {
            "total_conversations": total,
            "open_conversations": open_c,
            "pending_conversations": pending_c,
            "resolved_conversations": resolved_c,
            "overdue_conversations": overdue_c,
            "avg_first_response_minutes": round(sum(frt_samples) / len(frt_samples), 1) if frt_samples else None,
            "avg_resolution_minutes": round(sum(res_samples) / len(res_samples), 1) if res_samples else None,
            "sla_compliance_pct": round((compliant_c / total) * 100.0, 1) if total > 0 else 100.0,
            "status_breakdown": status_breakdown,
            "priority_breakdown": priority_breakdown,
            "agent_workload": agent_workload,
        },
        "policy": policy,
    }), 200
