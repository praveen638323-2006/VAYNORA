from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy.orm import selectinload

from extensions import db, socketio
from models import (
    Conversation,
    ConversationMember,
    GroupAuditLog,
    GroupInvitation,
    GroupReport,
    User,
)
from services.block_service import is_blocked_between
from services.messaging_service import broadcast_to_conversation_members, user_room_name

group_mgmt_bp = Blueprint("group_management", __name__, url_prefix="/api/groups")

VALID_POLICIES = {"all", "admins"}


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({"success": False, "message": "Invalid authentication token"}), 401)
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({"success": False, "message": "User account is unavailable or inactive"}), 403)
    return user, None


def _get_group_and_membership(group_id, user_id):
    group = db.session.get(Conversation, group_id)
    if not group or group.conversation_type != "group":
        return None, None, (jsonify({"success": False, "message": "Group not found"}), 404)
    membership = ConversationMember.query.filter_by(
        conversation_id=group_id,
        user_id=user_id,
    ).first()
    if not membership:
        return None, None, (jsonify({"success": False, "message": "You are not a member of this group"}), 403)
    return group, membership, None


def _effective_role(group, membership):
    if membership.user_id == group.created_by:
        return "owner"
    if membership.role == "admin":
        return "admin"
    return "member"


def _is_owner(group, user_id):
    return group.created_by == user_id


def _is_admin_or_owner(group, membership):
    return _is_owner(group, membership.user_id) or membership.role == "admin"


def _log_group_action(group_id, actor_id, action, target_user_id=None, details=None):
    db.session.add(
        GroupAuditLog(
            conversation_id=group_id,
            actor_id=actor_id,
            target_user_id=target_user_id,
            action=action,
            details=(details or "")[:255] or None,
        )
    )


def _serialize_group_member(group, member):
    u = member.user
    eff = _effective_role(group, member)
    return {
        "id": u.id,
        "user_id": u.id,
        "full_name": u.full_name,
        "email": u.email,
        "profile_picture": u.profile_picture,
        "bio": getattr(u, "bio", None),
        "role": member.role,
        "effective_role": eff,
        "is_owner": eff == "owner",
        "joined_at": member.joined_at.isoformat() if member.joined_at else None,
    }


def _emit_group_event(group_id, event_name, payload):
    broadcast_to_conversation_members(socketio, group_id, event_name, payload)


@group_mgmt_bp.route("/<int:group_id>/manage", methods=["GET"])
@jwt_required()
def get_group_management_details(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    members_rows = (
        ConversationMember.query.options(selectinload(ConversationMember.user))
        .filter_by(conversation_id=group_id)
        .all()
    )
    members = [_serialize_group_member(group, m) for m in members_rows if m.user]
    # Sort: owner first, then admins, then members alphabetically
    rank = {"owner": 0, "admin": 1, "member": 2}
    members.sort(key=lambda m: (rank.get(m["effective_role"], 9), (m["full_name"] or "").lower()))

    is_admin = _is_admin_or_owner(group, membership)
    invitations = []
    audit_logs = []
    if is_admin:
        inv_rows = (
            GroupInvitation.query.options(
                selectinload(GroupInvitation.invited_user),
                selectinload(GroupInvitation.invited_by),
            )
            .filter_by(conversation_id=group_id, status="pending")
            .order_by(GroupInvitation.created_at.desc())
            .all()
        )
        invitations = [inv.to_dict() for inv in inv_rows]

        log_rows = (
            GroupAuditLog.query.options(
                selectinload(GroupAuditLog.actor),
                selectinload(GroupAuditLog.target_user),
            )
            .filter_by(conversation_id=group_id)
            .order_by(GroupAuditLog.created_at.desc())
            .limit(40)
            .all()
        )
        audit_logs = [log.to_dict() for log in log_rows]

    return jsonify({
        "success": True,
        "group": {
            "id": group.id,
            "name": group.name,
            "description": group.description or "",
            "avatar_url": group.avatar_url or "",
            "created_by": group.created_by,
            "created_at": group.created_at.isoformat() if group.created_at else None,
            "send_messages_policy": getattr(group, "send_messages_policy", "all") or "all",
            "edit_info_policy": getattr(group, "edit_info_policy", "admins") or "admins",
            "invite_policy": getattr(group, "invite_policy", "admins") or "admins",
            "member_count": len(members),
            "admin_count": sum(1 for m in members if m["effective_role"] in {"owner", "admin"}),
        },
        "current_user_role": _effective_role(group, membership),
        "permissions": {
            "is_owner": _is_owner(group, user.id),
            "is_admin": is_admin,
            "can_edit_info": is_admin or (getattr(group, "edit_info_policy", "admins") == "all"),
            "can_invite": is_admin or (getattr(group, "invite_policy", "admins") == "all"),
            "can_send_messages": is_admin or (getattr(group, "send_messages_policy", "all") == "all"),
        },
        "members": members,
        "invitations": invitations,
        "audit_logs": audit_logs,
    }), 200


@group_mgmt_bp.route("/<int:group_id>/settings", methods=["PATCH"])
@jwt_required()
def update_group_settings(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    is_admin = _is_admin_or_owner(group, membership)
    can_edit_info = is_admin or (getattr(group, "edit_info_policy", "admins") == "all")
    changes = []

    if any(k in data for k in ("name", "description", "avatar_url")):
        if not can_edit_info:
            return jsonify({"success": False, "message": "Only admins can edit group information."}), 403

    if "name" in data:
        name = str(data.get("name") or "").strip()
        if not name:
            return jsonify({"success": False, "message": "Group name cannot be empty."}), 400
        if len(name) > 80:
            return jsonify({"success": False, "message": "Group name cannot exceed 80 characters."}), 400
        group.name = name
        changes.append("name")

    if "description" in data:
        desc = str(data.get("description") or "").strip()
        if len(desc) > 500:
            return jsonify({"success": False, "message": "Description cannot exceed 500 characters."}), 400
        group.description = desc or None
        changes.append("description")

    if "avatar_url" in data:
        av = str(data.get("avatar_url") or "").strip()
        if av and not (av.startswith("https://") or av.startswith("http://") or av.startswith("/")):
            return jsonify({"success": False, "message": "Avatar URL must be a valid HTTP(S) or relative URL."}), 400
        group.avatar_url = av[:500] or None
        changes.append("avatar")

    policy_fields = ("send_messages_policy", "edit_info_policy", "invite_policy")
    if any(k in data for k in policy_fields):
        if not is_admin:
            return jsonify({"success": False, "message": "Only group owners and admins can change permissions."}), 403
        for pf in policy_fields:
            if pf in data:
                val = str(data[pf] or "").strip().lower()
                if val not in VALID_POLICIES:
                    return jsonify({"success": False, "message": f"Invalid value for {pf}."}), 400
                setattr(group, pf, val)
                changes.append(pf)

    if changes:
        _log_group_action(group_id, user.id, "settings_updated", details=f"Updated: {', '.join(changes)}")
        db.session.commit()
        _emit_group_event(group_id, "group_updated", {
            "conversation_id": group_id,
            "name": group.name,
            "description": group.description or "",
            "avatar_url": group.avatar_url or "",
            "send_messages_policy": group.send_messages_policy,
            "edit_info_policy": group.edit_info_policy,
            "invite_policy": group.invite_policy,
        })

    return jsonify({"success": True, "message": "Group settings updated."}), 200


@group_mgmt_bp.route("/<int:group_id>/members", methods=["POST"])
@jwt_required()
def add_members(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    is_admin = _is_admin_or_owner(group, membership)
    can_invite = is_admin or (getattr(group, "invite_policy", "admins") == "all")
    if not can_invite:
        return jsonify({"success": False, "message": "You do not have permission to add members."}), 403

    data = request.get_json(silent=True) or {}
    raw_ids = data.get("member_ids")
    if not isinstance(raw_ids, list) or not raw_ids:
        return jsonify({"success": False, "message": "Select at least one contact to add."}), 400

    try:
        member_ids = list({int(uid) for uid in raw_ids if not isinstance(uid, bool)})
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "Invalid member ID."}), 400

    existing_ids = {
        m.user_id for m in ConversationMember.query.filter_by(conversation_id=group_id).all()
    }
    new_ids = [uid for uid in member_ids if uid not in existing_ids and uid != user.id]
    if not new_ids:
        return jsonify({"success": False, "message": "Selected contacts are already members."}), 400

    users = User.query.filter(User.id.in_(new_ids), User.is_active.is_(True)).all()
    if len(users) != len(new_ids):
        return jsonify({"success": False, "message": "One or more selected users are invalid or inactive."}), 400

    added = []
    skipped_blocked = []
    for u in users:
        if is_blocked_between(user.id, u.id):
            skipped_blocked.append(u.full_name)
            continue
        db.session.add(ConversationMember(
            conversation_id=group_id,
            user_id=u.id,
            role="member",
        ))
        # Resolve any pending invitation for this user
        GroupInvitation.query.filter_by(
            conversation_id=group_id,
            invited_user_id=u.id,
            status="pending",
        ).update({"status": "accepted", "responded_at": datetime.now(timezone.utc)})
        _log_group_action(group_id, user.id, "member_added", target_user_id=u.id, details=f"Added {u.full_name}")
        added.append(u)

    if not added:
        return jsonify({
            "success": False,
            "message": "Could not add selected contacts due to active blocking restrictions.",
        }), 403

    db.session.commit()
    payload = {
        "conversation_id": group_id,
        "added_user_ids": [u.id for u in added],
        "actor_id": user.id,
    }
    _emit_group_event(group_id, "group_member_added", payload)

    msg = f"Added {len(added)} member(s)."
    if skipped_blocked:
        msg += f" Skipped {len(skipped_blocked)} due to block settings."
    return jsonify({"success": True, "message": msg, "added_count": len(added)}), 200


@group_mgmt_bp.route("/<int:group_id>/members/<int:target_user_id>", methods=["DELETE"])
@jwt_required()
def remove_member(group_id, target_user_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    if not _is_admin_or_owner(group, membership):
        return jsonify({"success": False, "message": "Only group owners and admins can remove members."}), 403

    if target_user_id == group.created_by:
        return jsonify({"success": False, "message": "The group owner cannot be removed."}), 400

    target_member = ConversationMember.query.options(selectinload(ConversationMember.user)).filter_by(
        conversation_id=group_id,
        user_id=target_user_id,
    ).first()
    if not target_member:
        return jsonify({"success": False, "message": "Member not found in this group."}), 404

    if target_member.role == "admin" and not _is_owner(group, user.id):
        return jsonify({"success": False, "message": "Only the group owner can remove another admin."}), 403

    target_name = target_member.user.full_name if target_member.user else f"User {target_user_id}"
    db.session.delete(target_member)
    _log_group_action(group_id, user.id, "member_removed", target_user_id=target_user_id, details=f"Removed {target_name}")
    db.session.commit()

    payload = {"conversation_id": group_id, "removed_user_id": target_user_id, "actor_id": user.id}
    _emit_group_event(group_id, "group_member_removed", payload)
    socketio.emit("group_member_removed", payload, to=user_room_name(target_user_id))

    return jsonify({"success": True, "message": f"{target_name} removed from the group."}), 200


@group_mgmt_bp.route("/<int:group_id>/members/<int:target_user_id>/role", methods=["PATCH"])
@jwt_required()
def update_member_role(group_id, target_user_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    if not _is_admin_or_owner(group, membership):
        return jsonify({"success": False, "message": "Only group owners and admins can change member roles."}), 403

    if target_user_id == group.created_by:
        return jsonify({"success": False, "message": "Cannot change the group owner's role. Use ownership transfer instead."}), 400

    data = request.get_json(silent=True) or {}
    new_role = str(data.get("role") or "").strip().lower()
    if new_role not in {"admin", "member"}:
        return jsonify({"success": False, "message": "Role must be 'admin' or 'member'."}), 400

    target_member = ConversationMember.query.options(selectinload(ConversationMember.user)).filter_by(
        conversation_id=group_id,
        user_id=target_user_id,
    ).first()
    if not target_member:
        return jsonify({"success": False, "message": "Member not found in this group."}), 404

    if new_role == "member" and target_member.role == "admin" and not _is_owner(group, user.id):
        return jsonify({"success": False, "message": "Only the group owner can demote an admin."}), 403

    old_role = target_member.role
    target_member.role = new_role
    target_name = target_member.user.full_name if target_member.user else f"User {target_user_id}"
    action = "member_promoted" if new_role == "admin" else "admin_demoted"
    _log_group_action(
        group_id,
        user.id,
        action,
        target_user_id=target_user_id,
        details=f"{target_name}: {old_role} -> {new_role}",
    )
    db.session.commit()

    payload = {
        "conversation_id": group_id,
        "user_id": target_user_id,
        "role": new_role,
        "effective_role": new_role,
        "actor_id": user.id,
    }
    _emit_group_event(group_id, "group_role_updated", payload)

    return jsonify({"success": True, "message": f"{target_name} is now {new_role}.", **payload}), 200


@group_mgmt_bp.route("/<int:group_id>/transfer-ownership", methods=["POST"])
@jwt_required()
def transfer_ownership(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, _membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    if not _is_owner(group, user.id):
        return jsonify({"success": False, "message": "Only the group owner can transfer ownership."}), 403

    data = request.get_json(silent=True) or {}
    try:
        new_owner_id = int(data.get("new_owner_id"))
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "Invalid new_owner_id."}), 400

    if new_owner_id == user.id:
        return jsonify({"success": False, "message": "You are already the group owner."}), 400

    target_member = ConversationMember.query.options(selectinload(ConversationMember.user)).filter_by(
        conversation_id=group_id,
        user_id=new_owner_id,
    ).first()
    if not target_member:
        return jsonify({"success": False, "message": "Selected user must be a group member."}), 404

    group.created_by = new_owner_id
    target_member.role = "admin"
    target_name = target_member.user.full_name if target_member.user else f"User {new_owner_id}"
    _log_group_action(
        group_id,
        user.id,
        "ownership_transferred",
        target_user_id=new_owner_id,
        details=f"Ownership transferred to {target_name}",
    )
    db.session.commit()

    payload = {
        "conversation_id": group_id,
        "previous_owner_id": user.id,
        "new_owner_id": new_owner_id,
    }
    _emit_group_event(group_id, "group_ownership_transferred", payload)

    return jsonify({"success": True, "message": f"Ownership transferred to {target_name}.", **payload}), 200


@group_mgmt_bp.route("/<int:group_id>/leave", methods=["POST"])
@jwt_required()
def leave_group(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    if _is_owner(group, user.id):
        other_members = ConversationMember.query.filter(
            ConversationMember.conversation_id == group_id,
            ConversationMember.user_id != user.id,
        ).count()
        if other_members > 0:
            return jsonify({
                "success": False,
                "message": "Transfer ownership to another member before leaving this group.",
            }), 400

    db.session.delete(membership)
    _log_group_action(group_id, user.id, "member_left", target_user_id=user.id, details=f"{user.full_name} left")
    db.session.commit()

    payload = {"conversation_id": group_id, "removed_user_id": user.id, "left": True}
    _emit_group_event(group_id, "group_member_removed", payload)
    return jsonify({"success": True, "message": "You have left the group."}), 200


@group_mgmt_bp.route("/<int:group_id>/report", methods=["POST"])
@jwt_required()
def report_group(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    _group, _membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    data = request.get_json(silent=True) or {}
    reason = str(data.get("reason") or "").strip()
    if not reason:
        return jsonify({"success": False, "message": "Please provide a reason for reporting this group."}), 400
    if len(reason) > 255:
        reason = reason[:255]

    db.session.add(GroupReport(conversation_id=group_id, reporter_id=user.id, reason=reason))
    db.session.commit()
    return jsonify({"success": True, "message": "Group report submitted."}), 201


@group_mgmt_bp.route("/<int:group_id>", methods=["DELETE"])
@jwt_required()
def delete_group(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, _membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    if not _is_owner(group, user.id):
        return jsonify({"success": False, "message": "Only the group owner can delete this group."}), 403

    member_ids = [m.user_id for m in ConversationMember.query.filter_by(conversation_id=group_id).all()]
    db.session.delete(group)
    db.session.commit()

    for uid in member_ids:
        socketio.emit("group_deleted", {"conversation_id": group_id}, to=user_room_name(uid))

    return jsonify({"success": True, "message": "Group deleted successfully."}), 200


@group_mgmt_bp.route("/<int:group_id>/invitations", methods=["GET"])
@jwt_required()
def list_invitations(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr
    if not _is_admin_or_owner(group, membership):
        return jsonify({"success": False, "message": "Only group owners and admins can view invitations."}), 403

    rows = (
        GroupInvitation.query.options(
            selectinload(GroupInvitation.invited_user),
            selectinload(GroupInvitation.invited_by),
        )
        .filter_by(conversation_id=group_id, status="pending")
        .order_by(GroupInvitation.created_at.desc())
        .all()
    )
    return jsonify({"success": True, "invitations": [r.to_dict() for r in rows]}), 200


@group_mgmt_bp.route("/<int:group_id>/invitations", methods=["POST"])
@jwt_required()
def create_invitation(group_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr

    is_admin = _is_admin_or_owner(group, membership)
    if not (is_admin or getattr(group, "invite_policy", "admins") == "all"):
        return jsonify({"success": False, "message": "You do not have permission to invite members."}), 403

    data = request.get_json(silent=True) or {}
    try:
        invited_user_id = int(data.get("user_id"))
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "Invalid user_id."}), 400

    target = db.session.get(User, invited_user_id)
    if not target or not target.is_active:
        return jsonify({"success": False, "message": "User not found or inactive."}), 404
    if is_blocked_between(user.id, invited_user_id):
        return jsonify({"success": False, "message": "Cannot invite this user due to block restrictions."}), 403

    existing_member = ConversationMember.query.filter_by(
        conversation_id=group_id,
        user_id=invited_user_id,
    ).first()
    if existing_member:
        return jsonify({"success": False, "message": "User is already a group member."}), 400

    existing_inv = GroupInvitation.query.filter_by(
        conversation_id=group_id,
        invited_user_id=invited_user_id,
        status="pending",
    ).first()
    if existing_inv:
        return jsonify({"success": False, "message": "An invitation is already pending for this user."}), 409

    inv = GroupInvitation(
        conversation_id=group_id,
        invited_user_id=invited_user_id,
        invited_by_id=user.id,
        status="pending",
    )
    db.session.add(inv)
    _log_group_action(group_id, user.id, "invitation_sent", target_user_id=invited_user_id, details=f"Invited {target.full_name}")
    db.session.commit()

    socketio.emit("group_invitation_received", inv.to_dict(), to=user_room_name(invited_user_id))
    return jsonify({"success": True, "message": "Invitation sent.", "invitation": inv.to_dict()}), 201


@group_mgmt_bp.route("/<int:group_id>/invitations/<int:inv_id>", methods=["DELETE"])
@jwt_required()
def revoke_invitation(group_id, inv_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    group, membership, gerr = _get_group_and_membership(group_id, user.id)
    if gerr:
        return gerr
    if not _is_admin_or_owner(group, membership):
        return jsonify({"success": False, "message": "Only group owners and admins can revoke invitations."}), 403

    inv = GroupInvitation.query.filter_by(id=inv_id, conversation_id=group_id).first()
    if not inv:
        return jsonify({"success": False, "message": "Invitation not found."}), 404
    if inv.status != "pending":
        return jsonify({"success": False, "message": "Only pending invitations can be revoked."}), 400

    inv.status = "revoked"
    inv.responded_at = datetime.now(timezone.utc)
    _log_group_action(group_id, user.id, "invitation_revoked", target_user_id=inv.invited_user_id)
    db.session.commit()
    return jsonify({"success": True, "message": "Invitation revoked."}), 200


@group_mgmt_bp.route("/<int:group_id>/invitations/<int:inv_id>/respond", methods=["POST"])
@jwt_required()
def respond_invitation(group_id, inv_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err

    inv = GroupInvitation.query.filter_by(
        id=inv_id,
        conversation_id=group_id,
        invited_user_id=user.id,
        status="pending",
    ).first()
    if not inv:
        return jsonify({"success": False, "message": "Pending invitation not found."}), 404

    data = request.get_json(silent=True) or {}
    decision = str(data.get("decision") or "").strip().lower()
    if decision not in {"accept", "decline"}:
        return jsonify({"success": False, "message": "Decision must be 'accept' or 'decline'."}), 400

    inv.status = "accepted" if decision == "accept" else "declined"
    inv.responded_at = datetime.now(timezone.utc)

    if decision == "accept":
        exists = ConversationMember.query.filter_by(conversation_id=group_id, user_id=user.id).first()
        if not exists:
            db.session.add(ConversationMember(conversation_id=group_id, user_id=user.id, role="member"))
            _log_group_action(group_id, user.id, "invitation_accepted", target_user_id=user.id)

    db.session.commit()
    if decision == "accept":
        _emit_group_event(group_id, "group_member_added", {"conversation_id": group_id, "added_user_ids": [user.id]})

    return jsonify({"success": True, "status": inv.status}), 200
