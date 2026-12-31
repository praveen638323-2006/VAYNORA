from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from extensions import db
from models import User
from services.encryption_service import EncryptionError
from services.key_manager import KeyManagementError
from services.rbac_service import (
    get_role_catalog,
    get_workspace_membership,
    require_workspace_permission,
)
from services.workspace_service import (
    activate_business_account,
    add_workspace_member_direct,
    cancel_workspace_invitation,
    create_workspace_channel,
    create_workspace_invitation,
    create_workspace_record,
    get_workspace_counts_map,
    list_incoming_invitations_for_user,
    list_workspace_activities,
    list_workspace_conversations,
    list_workspace_invitations,
    list_workspace_members_filtered,
    list_workspaces_for_user,
    remove_workspace_member_record,
    respond_to_workspace_invitation,
    serialize_user_account,
    serialize_workspace,
    update_workspace_member_role,
    update_workspace_record,
)

workspaces_bp = Blueprint("workspaces", __name__, url_prefix="/api/workspaces")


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


@workspaces_bp.route("/account", methods=["POST"])
@jwt_required()
def enable_business_account():
    """Enable a user's business account and optionally create their first workspace."""
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = request.get_json(silent=True)
    if data is not None and not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400
    data = data or {}

    workspace_payload = None
    if isinstance(data.get("workspace_name"), str) and data.get("workspace_name").strip():
        workspace_payload = {
            "name": data.get("workspace_name"),
            "description": data.get("description"),
            "industry": data.get("industry"),
            "business_email": data.get("business_email"),
            "website": data.get("website"),
            "timezone": data.get("timezone"),
        }

    created_ws = None
    created_membership = None
    if workspace_payload:
        created_ws, created_membership, err_msg, status_code = create_workspace_record(
            user, workspace_payload, commit=False
        )
        if err_msg:
            db.session.rollback()
            return jsonify({"success": False, "message": err_msg}), status_code
    else:
        activate_business_account(user)

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return jsonify({"success": False, "message": "Failed to activate business account"}), 500

    response_payload = {
        "success": True,
        "message": "Business account enabled successfully",
        "user": serialize_user_account(user, include_created_at=True),
    }
    if created_ws and created_membership:
        response_payload["workspace"] = serialize_workspace(
            created_ws, created_membership, member_count=1, channel_count=1
        )

    return jsonify(response_payload), 200


@workspaces_bp.route("/", methods=["GET"])
@jwt_required()
def list_workspaces():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspaces = list_workspaces_for_user(user.id)
    return jsonify({
        "success": True,
        "account_type": user.account_type or "personal",
        "business_profile_enabled_at": (
            user.business_profile_enabled_at.isoformat()
            if user.business_profile_enabled_at
            else None
        ),
        "total_workspaces": len(workspaces),
        "workspaces": workspaces,
        "role_catalog": get_role_catalog(),
    }), 200


@workspaces_bp.route("/", methods=["POST"])
@jwt_required()
def create_workspace():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    workspace, membership, err_msg, status_code = create_workspace_record(user, data)
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Business workspace created successfully",
        "user": serialize_user_account(user, include_created_at=True),
        "workspace": serialize_workspace(workspace, membership, member_count=1, channel_count=1),
    }), 201


@workspaces_bp.route("/invitations/incoming", methods=["GET"])
@jwt_required()
def get_incoming_invitations():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    status_filter = (request.args.get("status") or "pending").strip().lower()
    invitations = list_incoming_invitations_for_user(user, status_filter=status_filter)
    return jsonify({
        "success": True,
        "total_invitations": len(invitations),
        "invitations": invitations,
    }), 200


@workspaces_bp.route("/invitations/<int:invitation_id>/accept", methods=["POST"])
@jwt_required()
def accept_workspace_invitation(invitation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    payload, err_msg, status_code = respond_to_workspace_invitation(
        user, invitation_id, "accept"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Workspace invitation accepted",
        **payload,
    }), 200


@workspaces_bp.route("/invitations/<int:invitation_id>/reject", methods=["POST"])
@jwt_required()
def reject_workspace_invitation(invitation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    payload, err_msg, status_code = respond_to_workspace_invitation(
        user, invitation_id, "reject"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Workspace invitation rejected",
        **payload,
    }), 200


@workspaces_bp.route("/<int:workspace_id>", methods=["GET"])
@jwt_required()
def get_workspace_detail(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, membership, err_msg, status_code = get_workspace_membership(
        workspace_id, user.id
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    member_counts, channel_counts = get_workspace_counts_map([workspace.id])
    return jsonify({
        "success": True,
        "workspace": serialize_workspace(
            workspace,
            membership,
            member_count=member_counts.get(workspace.id, 0),
            channel_count=channel_counts.get(workspace.id, 0),
        ),
        "role_catalog": get_role_catalog(),
    }), 200


@workspaces_bp.route("/<int:workspace_id>/settings", methods=["PUT", "PATCH"])
@jwt_required()
def update_workspace_settings_route(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    workspace, membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.settings.update"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    err_msg, status_code = update_workspace_record(workspace, data, actor_id=user.id)
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    member_counts, channel_counts = get_workspace_counts_map([workspace.id])
    return jsonify({
        "success": True,
        "message": "Workspace settings updated successfully",
        "workspace": serialize_workspace(
            workspace,
            membership,
            member_count=member_counts.get(workspace.id, 0),
            channel_count=channel_counts.get(workspace.id, 0),
        ),
    }), 200


@workspaces_bp.route("/<int:workspace_id>/members", methods=["GET"])
@jwt_required()
def list_workspace_members(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.members.read"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    search_q = request.args.get("q", "").strip()
    role_filter = request.args.get("role", "").strip().lower()
    status_filter = (request.args.get("status") or "active").strip().lower()

    members = list_workspace_members_filtered(
        workspace,
        search_q=search_q,
        role_filter=role_filter,
        status_filter=status_filter,
    )

    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "total_members": len(members),
        "members": members,
        "role_catalog": get_role_catalog(),
    }), 200


@workspaces_bp.route("/<int:workspace_id>/members", methods=["POST"])
@jwt_required()
def add_workspace_member(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    workspace, actor_membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.members.manage"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    member_payload, err_msg, status_code = add_workspace_member_direct(
        workspace, actor_membership, data
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Team member added successfully",
        "member": member_payload,
    }), 201


@workspaces_bp.route("/<int:workspace_id>/members/<int:target_user_id>/role", methods=["PUT", "PATCH"])
@jwt_required()
def update_member_role_route(workspace_id, target_user_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    workspace, actor_membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.roles.assign"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    member_payload, err_msg, status_code = update_workspace_member_role(
        workspace, actor_membership, target_user_id, data
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Member role updated successfully",
        "member": member_payload,
    }), 200


@workspaces_bp.route("/<int:workspace_id>/members/<int:target_user_id>", methods=["DELETE"])
@jwt_required()
def remove_member_route(workspace_id, target_user_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, actor_membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.members.manage"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    err_msg, status_code = remove_workspace_member_record(
        workspace, actor_membership, target_user_id
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Member removed from workspace",
    }), 200


@workspaces_bp.route("/<int:workspace_id>/invitations", methods=["GET"])
@jwt_required()
def list_invitations_route(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.invitations.read"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    status_filter = (request.args.get("status") or "all").strip().lower()
    invitations, counts = list_workspace_invitations(
        workspace.id, status_filter=status_filter
    )
    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "total_invitations": len(invitations),
        "counts": counts,
        "invitations": invitations,
    }), 200


@workspaces_bp.route("/<int:workspace_id>/invitations", methods=["POST"])
@jwt_required()
def send_invitation_route(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    workspace, actor_membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.members.invite"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    invitation_payload, err_msg, status_code = create_workspace_invitation(
        workspace, actor_membership, data
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Workspace invitation sent successfully",
        "invitation": invitation_payload,
    }), 201


@workspaces_bp.route(
    "/<int:workspace_id>/invitations/<int:invitation_id>/cancel",
    methods=["POST"],
)
@workspaces_bp.route(
    "/<int:workspace_id>/invitations/<int:invitation_id>",
    methods=["DELETE"],
)
@jwt_required()
def cancel_invitation_route(workspace_id, invitation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, actor_membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.invitations.manage"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    invitation_payload, err_msg, status_code = cancel_workspace_invitation(
        workspace, actor_membership, invitation_id
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Workspace invitation cancelled",
        "invitation": invitation_payload,
    }), 200


@workspaces_bp.route("/<int:workspace_id>/activity", methods=["GET"])
@jwt_required()
def list_workspace_activity_route(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    workspace, _membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.activity.read"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    action_filter = request.args.get("action", "").strip()
    raw_limit = request.args.get("limit", "50")
    try:
        limit = int(raw_limit)
    except (ValueError, TypeError):
        limit = 50

    activities = list_workspace_activities(
        workspace.id,
        action_filter=action_filter,
        limit=limit,
    )
    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "total_activities": len(activities),
        "activities": activities,
    }), 200


@workspaces_bp.route("/<int:workspace_id>/conversations", methods=["GET"])
@jwt_required()
def get_workspace_conversations_route(workspace_id):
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
            "Failed to decrypt workspace conversation preview workspace_id=%s",
            workspace.id,
        )
        return jsonify({
            "success": False,
            "message": "Unable to decrypt workspace messages.",
        }), 500

    return jsonify({
        "success": True,
        "workspace_id": workspace.id,
        "total_conversations": len(conversations),
        "conversations": conversations,
    }), 200


@workspaces_bp.route("/<int:workspace_id>/conversations", methods=["POST"])
@jwt_required()
def create_workspace_conversation_route(workspace_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    workspace, membership, err_msg, status_code = require_workspace_permission(
        workspace_id, user.id, "workspace.conversations.create"
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    channel_payload, err_msg, status_code = create_workspace_channel(
        workspace, membership.user_id, data
    )
    if err_msg:
        return jsonify({"success": False, "message": err_msg}), status_code

    return jsonify({
        "success": True,
        "message": "Business channel created successfully",
        "conversation": channel_payload,
    }), 201
