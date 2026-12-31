from datetime import datetime, timedelta, timezone
import json
import re
import secrets

from sqlalchemy import func
from sqlalchemy.orm import selectinload

from extensions import db
from services.auth_security_service import hash_token_identifier
from models import (
    Conversation,
    ConversationMember,
    Message,
    MessageReceipt,
    User,
    Workspace,
    WorkspaceActivity,
    WorkspaceInvitation,
    WorkspaceMember,
    
)
from services.messaging_service import compute_unread_count, serialize_message
from services.presence_service import is_user_online
from services.rbac_service import (
    ASSIGNABLE_DEFAULT_ROLES,
    WORKSPACE_ROLES,
    can_assign_role,
    can_manage_member,
    get_assignable_roles_for,
    get_effective_permissions,
)

_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_SLUG_CLEAN_REGEX = re.compile(r"[^a-z0-9]+")

DEFAULT_INVITATION_EXPIRY_DAYS = 7
MAX_INVITATION_EXPIRY_DAYS = 30
INVITATION_STATUSES = ("pending", "accepted", "rejected", "cancelled", "expired")


def _as_utc(dt):
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _escape_like(value):
    return (
        value
        .replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )


def record_workspace_activity(
    workspace_id,
    actor_id,
    action,
    target_user_id=None,
    details=None,
):
    """Append an immutable audit log entry for workspace actions."""
    serialized_details = json.dumps(details) if details is not None else None
    entry = WorkspaceActivity(
        workspace_id=workspace_id,
        actor_id=actor_id,
        target_user_id=target_user_id,
        action=action,
        details=serialized_details,
        created_at=datetime.now(timezone.utc),
    )
    db.session.add(entry)
    return entry


def serialize_user_account(user, include_created_at=False):
    payload = {
        "id": user.id,
        "full_name": user.full_name,
        "email": user.email,
        "profile_picture": user.profile_picture,
        "bio": getattr(user, "bio", None),
        "account_type": user.account_type or "personal",
        "business_profile_enabled_at": (
            user.business_profile_enabled_at.isoformat()
            if user.business_profile_enabled_at
            else None
        ),
    }
    if include_created_at and user.created_at:
        payload["created_at"] = user.created_at.isoformat()
    return payload


def serialize_workspace(workspace, membership, member_count=0, channel_count=0):
    role = membership.role if membership else "member"
    return {
        "id": workspace.id,
        "name": workspace.name,
        "slug": workspace.slug,
        "description": workspace.description or "",
        "industry": workspace.industry or "",
        "business_email": workspace.business_email or "",
        "website": workspace.website or "",
        "timezone": workspace.timezone or "UTC",
        "owner_id": workspace.owner_id,
        "is_owner": bool(membership and workspace.owner_id == membership.user_id),
        "role": role,
        "permissions": get_effective_permissions(role, workspace=workspace),
        "assignable_roles": get_assignable_roles_for(role),
        "member_count": int(member_count),
        "channel_count": int(channel_count),
        "settings": {
            "default_member_role": workspace.default_member_role or "member",
            "allow_member_channel_creation": bool(workspace.allow_member_channel_creation),
            "require_approval_for_external": bool(workspace.require_approval_for_external),
        },
        "created_at": workspace.created_at.isoformat() if workspace.created_at else None,
        "updated_at": workspace.updated_at.isoformat() if workspace.updated_at else None,
    }


def serialize_invitation(invitation, include_workspace=False):
    expires_utc = _as_utc(invitation.expires_at)
    payload = {
        "id": invitation.id,
        "workspace_id": invitation.workspace_id,
        "email": invitation.email,
        "invited_user_id": invitation.invited_user_id,
        "role": invitation.role,
        "status": invitation.status,
        "message": invitation.message or "",
        "invited_by": invitation.invited_by,
        "inviter_name": invitation.inviter.full_name if getattr(invitation, "inviter", None) else None,
        "inviter_email": invitation.inviter.email if getattr(invitation, "inviter", None) else None,
        "expires_at": expires_utc.isoformat() if expires_utc else None,
        "responded_at": invitation.responded_at.isoformat() if invitation.responded_at else None,
        "created_at": invitation.created_at.isoformat() if invitation.created_at else None,
    }
    if include_workspace and getattr(invitation, "workspace", None):
        ws = invitation.workspace
        payload["workspace"] = {
            "id": ws.id,
            "name": ws.name,
            "slug": ws.slug,
            "industry": ws.industry or "",
            "description": ws.description or "",
        }
    return payload


def serialize_activity(activity):
    parsed_details = {}
    if activity.details:
        try:
            parsed_details = json.loads(activity.details)
        except Exception:
            parsed_details = {}

    actor = getattr(activity, "actor", None)
    target = getattr(activity, "target_user", None)
    return {
        "id": activity.id,
        "workspace_id": activity.workspace_id,
        "action": activity.action,
        "actor": (
            {"id": actor.id, "full_name": actor.full_name, "email": actor.email}
            if actor
            else None
        ),
        "target_user": (
            {"id": target.id, "full_name": target.full_name, "email": target.email}
            if target
            else None
        ),
        "details": parsed_details,
        "created_at": activity.created_at.isoformat() if activity.created_at else None,
    }


def generate_unique_slug(name):
    base = _SLUG_CLEAN_REGEX.sub("-", (name or "").strip().lower()).strip("-")
    if not base:
        base = "workspace"
    base = base[:110]

    candidate = base
    suffix = 2
    while db.session.query(Workspace.id).filter_by(slug=candidate).first() is not None:
        candidate = f"{base}-{suffix}"
        suffix += 1
    return candidate


def _validate_optional_text(value, field_label, max_length):
    if value is None:
        return None, None
    if not isinstance(value, str):
        return None, f"{field_label} must be text"
    cleaned = value.strip()
    if len(cleaned) > max_length:
        return None, f"{field_label} cannot exceed {max_length} characters"
    return (cleaned or None), None


def _validate_optional_email(value):
    cleaned, err = _validate_optional_text(value, "Business email", 120)
    if err:
        return None, err
    if cleaned and not _EMAIL_REGEX.match(cleaned.lower()):
        return None, "Please provide a valid business email address"
    return (cleaned.lower() if cleaned else None), None


def _validate_optional_website(value):
    cleaned, err = _validate_optional_text(value, "Website", 255)
    if err:
        return None, err
    if cleaned and not (
        cleaned.startswith("http://") or cleaned.startswith("https://")
    ):
        return None, "Website must start with http:// or https://"
    return cleaned, None


def activate_business_account(user):
    now = datetime.now(timezone.utc)
    if user.account_type != "business":
        user.account_type = "business"
    if not user.business_profile_enabled_at:
        user.business_profile_enabled_at = now


def _ensure_user_in_default_channel(workspace_id, user_id, now=None):
    """Ensure new workspace members can participate in the workspace's General channel."""
    general_channel = (
        Conversation.query.filter_by(
            workspace_id=workspace_id,
            conversation_type="business",
            name="General",
        )
        .order_by(Conversation.id.asc())
        .first()
    )
    if not general_channel:
        return
    existing = ConversationMember.query.filter_by(
        conversation_id=general_channel.id,
        user_id=user_id,
    ).first()
    if not existing:
        db.session.add(
            ConversationMember(
                conversation_id=general_channel.id,
                user_id=user_id,
                role="member",
                joined_at=now or datetime.now(timezone.utc),
            )
        )


def create_workspace_record(owner_user, data, commit=True):
    raw_name = data.get("name")
    if not isinstance(raw_name, str) or len(raw_name.strip()) < 2:
        return None, None, "Workspace name must be at least 2 characters", 400

    name = raw_name.strip()
    if len(name) > 120:
        return None, None, "Workspace name cannot exceed 120 characters", 400

    description, desc_err = _validate_optional_text(data.get("description"), "Description", 500)
    if desc_err:
        return None, None, desc_err, 400

    industry, ind_err = _validate_optional_text(data.get("industry"), "Industry", 80)
    if ind_err:
        return None, None, ind_err, 400

    business_email, email_err = _validate_optional_email(data.get("business_email"))
    if email_err:
        return None, None, email_err, 400

    website, web_err = _validate_optional_website(data.get("website"))
    if web_err:
        return None, None, web_err, 400

    tz_val, tz_err = _validate_optional_text(data.get("timezone"), "Timezone", 64)
    if tz_err:
        return None, None, tz_err, 400

    now = datetime.now(timezone.utc)
    activate_business_account(owner_user)

    workspace = Workspace(
        name=name,
        slug=generate_unique_slug(name),
        description=description,
        industry=industry,
        business_email=business_email,
        website=website,
        timezone=tz_val or "UTC",
        owner_id=owner_user.id,
        created_at=now,
    )
    db.session.add(workspace)
    db.session.flush()

    owner_membership = WorkspaceMember(
        workspace_id=workspace.id,
        user_id=owner_user.id,
        role="owner",
        status="active",
        joined_at=now,
    )
    db.session.add(owner_membership)

    default_channel = Conversation(
        name="General",
        conversation_type="business",
        created_by=owner_user.id,
        workspace_id=workspace.id,
        created_at=now,
    )
    db.session.add(default_channel)
    db.session.flush()

    db.session.add(
        ConversationMember(
            conversation_id=default_channel.id,
            user_id=owner_user.id,
            role="admin",
            joined_at=now,
        )
    )

    record_workspace_activity(
        workspace.id,
        owner_user.id,
        "workspace.created",
        target_user_id=owner_user.id,
        details={"workspace_name": workspace.name},
    )

    if commit:
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            return None, None, "Failed to create workspace", 500

    return workspace, owner_membership, None, 201


def update_workspace_record(workspace, data, actor_id=None):
    if "name" in data:
        raw_name = data.get("name")
        if not isinstance(raw_name, str) or len(raw_name.strip()) < 2:
            return "Workspace name must be at least 2 characters", 400
        cleaned_name = raw_name.strip()
        if len(cleaned_name) > 120:
            return "Workspace name cannot exceed 120 characters", 400
        workspace.name = cleaned_name

    if "description" in data:
        description, err = _validate_optional_text(data.get("description"), "Description", 500)
        if err:
            return err, 400
        workspace.description = description

    if "industry" in data:
        industry, err = _validate_optional_text(data.get("industry"), "Industry", 80)
        if err:
            return err, 400
        workspace.industry = industry

    if "business_email" in data:
        business_email, err = _validate_optional_email(data.get("business_email"))
        if err:
            return err, 400
        workspace.business_email = business_email

    if "website" in data:
        website, err = _validate_optional_website(data.get("website"))
        if err:
            return err, 400
        workspace.website = website

    if "timezone" in data:
        tz_val, err = _validate_optional_text(data.get("timezone"), "Timezone", 64)
        if err:
            return err, 400
        workspace.timezone = tz_val or "UTC"

    settings_payload = data.get("settings") if isinstance(data.get("settings"), dict) else data
    if "default_member_role" in settings_payload:
        default_role = settings_payload.get("default_member_role")
        if default_role not in ASSIGNABLE_DEFAULT_ROLES:
            return (
                f"default_member_role must be one of: {', '.join(ASSIGNABLE_DEFAULT_ROLES)}",
                400,
            )
        workspace.default_member_role = default_role

    if "allow_member_channel_creation" in settings_payload:
        val = settings_payload.get("allow_member_channel_creation")
        if not isinstance(val, bool):
            return "allow_member_channel_creation must be a boolean", 400
        workspace.allow_member_channel_creation = val

    if "require_approval_for_external" in settings_payload:
        val = settings_payload.get("require_approval_for_external")
        if not isinstance(val, bool):
            return "require_approval_for_external must be a boolean", 400
        workspace.require_approval_for_external = val

    workspace.updated_at = datetime.now(timezone.utc)
    record_workspace_activity(
        workspace.id,
        actor_id or workspace.owner_id,
        "workspace.settings.updated",
        details={"workspace_name": workspace.name},
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return "Failed to update workspace settings", 500

    return None, 200


def get_workspace_counts_map(workspace_ids):
    if not workspace_ids:
        return {}, {}

    member_rows = (
        db.session.query(WorkspaceMember.workspace_id, func.count(WorkspaceMember.id))
        .filter(
            WorkspaceMember.workspace_id.in_(workspace_ids),
            WorkspaceMember.status == "active",
        )
        .group_by(WorkspaceMember.workspace_id)
        .all()
    )
    channel_rows = (
        db.session.query(Conversation.workspace_id, func.count(Conversation.id))
        .filter(Conversation.workspace_id.in_(workspace_ids))
        .group_by(Conversation.workspace_id)
        .all()
    )
    return dict(member_rows), dict(channel_rows)


def list_workspaces_for_user(user_id):
    rows = (
        db.session.query(Workspace, WorkspaceMember)
        .join(WorkspaceMember, Workspace.id == WorkspaceMember.workspace_id)
        .filter(
            WorkspaceMember.user_id == user_id,
            WorkspaceMember.status == "active",
            Workspace.is_active.is_(True),
        )
        .order_by((Workspace.owner_id == user_id).desc(), Workspace.created_at.asc(), Workspace.id.asc())
        .all()
    )

    ws_ids = [ws.id for ws, _member in rows]
    member_counts, channel_counts = get_workspace_counts_map(ws_ids)

    return [
        serialize_workspace(
            ws,
            member,
            member_count=member_counts.get(ws.id, 0),
            channel_count=channel_counts.get(ws.id, 0),
        )
        for ws, member in rows
    ]


def list_workspace_members_filtered(
    workspace,
    search_q="",
    role_filter="",
    status_filter="active",
):
    query = (
        WorkspaceMember.query
        .join(User, WorkspaceMember.user_id == User.id)
        .options(selectinload(WorkspaceMember.user))
        .filter(
            WorkspaceMember.workspace_id == workspace.id,
            User.is_active.is_(True),
        )
    )

    if status_filter and status_filter != "all":
        query = query.filter(WorkspaceMember.status == status_filter)

    if role_filter and role_filter in WORKSPACE_ROLES:
        query = query.filter(WorkspaceMember.role == role_filter)

    if search_q:
        pattern = f"%{_escape_like(search_q.strip())}%"
        query = query.filter(
            db.or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.email.ilike(pattern, escape="\\"),
            )
        )

    members = query.order_by(WorkspaceMember.joined_at.asc(), WorkspaceMember.id.asc()).all()
    result = []
    for m in members:
        member_user = m.user
        if member_user:
            result.append({
                "id": member_user.id,
                "full_name": member_user.full_name,
                "email": member_user.email,
                "profile_picture": member_user.profile_picture,
                "role": m.role,
                "status": m.status,
                "is_owner": workspace.owner_id == member_user.id,
                "is_online": is_user_online(member_user.id),
                "joined_at": m.joined_at.isoformat() if m.joined_at else None,
            })
    return result


def add_workspace_member_direct(workspace, actor_membership, data):
    raw_email = data.get("email")
    raw_user_id = data.get("user_id")
    target_user = None

    if raw_user_id is not None and not isinstance(raw_user_id, bool):
        try:
            target_user = db.session.get(User, int(raw_user_id))
        except (ValueError, TypeError):
            return None, "Invalid user_id", 400
    elif isinstance(raw_email, str) and raw_email.strip():
        email = raw_email.strip().lower()
        target_user = User.query.filter_by(email=email).first()
    else:
        return None, "Provide a valid member email or user_id", 400

    if not target_user or not target_user.is_active:
        return None, "Target user account not found or inactive", 404

    requested_role = data.get("role") or workspace.default_member_role or "member"
    if not isinstance(requested_role, str):
        return None, "Invalid role", 400
    requested_role = requested_role.strip().lower()

    if requested_role == "owner":
        return None, "Owner role cannot be assigned when adding members", 403
    if not can_assign_role(actor_membership.role, requested_role):
        return None, "You do not have permission to assign this role", 403

    existing = WorkspaceMember.query.filter_by(
        workspace_id=workspace.id,
        user_id=target_user.id,
    ).first()

    now = datetime.now(timezone.utc)
    if existing and existing.status == "active":
        return None, "User is already an active member of this workspace", 409

    if existing:
        existing.status = "active"
        existing.role = requested_role
        existing.updated_at = now
        member_record = existing
    else:
        member_record = WorkspaceMember(
            workspace_id=workspace.id,
            user_id=target_user.id,
            role=requested_role,
            status="active",
            joined_at=now,
        )
        db.session.add(member_record)

    _ensure_user_in_default_channel(workspace.id, target_user.id, now=now)

    # Close any matching pending invitation cleanly
    pending_invites = WorkspaceInvitation.query.filter_by(
        workspace_id=workspace.id,
        email=target_user.email.lower(),
        status="pending",
    ).all()
    for inv in pending_invites:
        inv.status = "accepted"
        inv.invited_user_id = target_user.id
        inv.responded_at = now
        inv.updated_at = now

    record_workspace_activity(
        workspace.id,
        actor_membership.user_id,
        "member.added",
        target_user_id=target_user.id,
        details={"email": target_user.email, "role": requested_role},
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to add team member", 500

    return {
        "id": target_user.id,
        "full_name": target_user.full_name,
        "email": target_user.email,
        "profile_picture": target_user.profile_picture,
        "role": member_record.role,
        "status": member_record.status,
        "is_owner": workspace.owner_id == target_user.id,
        "joined_at": member_record.joined_at.isoformat() if member_record.joined_at else None,
    }, None, 201


def update_workspace_member_role(workspace, actor_membership, target_user_id, data):
    raw_role = data.get("role")
    if not isinstance(raw_role, str) or not raw_role.strip():
        return None, "Role is required", 400
    new_role = raw_role.strip().lower()

    if new_role == "owner":
        return None, "Owner role cannot be assigned manually", 403
    if new_role not in WORKSPACE_ROLES:
        return None, "Invalid workspace role", 400

    if target_user_id == actor_membership.user_id:
        return None, "You cannot change your own workspace role", 400

    if target_user_id == workspace.owner_id:
        return None, "Workspace owner role cannot be modified", 403

    target_member = WorkspaceMember.query.filter_by(
        workspace_id=workspace.id,
        user_id=target_user_id,
        status="active",
    ).first()
    if not target_member:
        return None, "Member not found in this workspace", 404

    if target_member.role == "owner":
        return None, "Workspace owner role cannot be modified", 403

    if not can_manage_member(actor_membership.role, target_member.role):
        return None, "You do not have permission to change this member's role", 403

    if not can_assign_role(actor_membership.role, new_role):
        return None, "You do not have permission to assign this role", 403

    if target_member.role == new_role:
        target_user = db.session.get(User, target_user_id)
        return {
            "id": target_user_id,
            "full_name": target_user.full_name if target_user else None,
            "email": target_user.email if target_user else None,
            "role": target_member.role,
            "status": target_member.status,
            "is_owner": False,
        }, None, 200

    old_role = target_member.role
    target_member.role = new_role
    target_member.updated_at = datetime.now(timezone.utc)

    record_workspace_activity(
        workspace.id,
        actor_membership.user_id,
        "member.role_updated",
        target_user_id=target_user_id,
        details={"old_role": old_role, "new_role": new_role},
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to update member role", 500

    target_user = db.session.get(User, target_user_id)
    return {
        "id": target_user_id,
        "full_name": target_user.full_name if target_user else None,
        "email": target_user.email if target_user else None,
        "role": target_member.role,
        "status": target_member.status,
        "is_owner": False,
    }, None, 200


def remove_workspace_member_record(workspace, actor_membership, target_user_id):
    if target_user_id == workspace.owner_id:
        return "Workspace owner cannot be removed", 403

    target_member = WorkspaceMember.query.filter_by(
        workspace_id=workspace.id,
        user_id=target_user_id,
        status="active",
    ).first()
    if not target_member:
        return "Member not found in this workspace", 404

    if target_member.role == "owner":
        return "Workspace owner cannot be removed", 403

    if target_user_id == actor_membership.user_id:
        return "Use a leave workflow rather than member removal for yourself", 400

    if not can_manage_member(actor_membership.role, target_member.role):
        return "You do not have permission to remove this member", 403

    removed_role = target_member.role
    target_user = db.session.get(User, target_user_id)

    # Revoke access from all channels strictly scoped to this workspace only
    ws_conv_ids = [
        row[0]
        for row in db.session.query(Conversation.id)
        .filter(Conversation.workspace_id == workspace.id)
        .all()
    ]
    if ws_conv_ids:
        ConversationMember.query.filter(
            ConversationMember.conversation_id.in_(ws_conv_ids),
            ConversationMember.user_id == target_user_id,
        ).delete(synchronize_session=False)

    db.session.delete(target_member)
    record_workspace_activity(
        workspace.id,
        actor_membership.user_id,
        "member.removed",
        target_user_id=target_user_id,
        details={
            "email": target_user.email if target_user else None,
            "previous_role": removed_role,
        },
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return "Failed to remove workspace member", 500

    return None, 200


def expire_stale_invitations(workspace_id=None, email=None):
    now = datetime.now(timezone.utc)
    query = WorkspaceInvitation.query.filter(WorkspaceInvitation.status == "pending")
    if workspace_id is not None:
        query = query.filter(WorkspaceInvitation.workspace_id == workspace_id)
    if email is not None:
        query = query.filter(WorkspaceInvitation.email == email.strip().lower())

    changed = False
    for inv in query.all():
        exp = _as_utc(inv.expires_at)
        if exp and exp <= now:
            inv.status = "expired"
            inv.updated_at = now
            record_workspace_activity(
                inv.workspace_id,
                inv.invited_by,
                "invitation.expired",
                target_user_id=inv.invited_user_id,
                details={"email": inv.email, "role": inv.role},
            )
            changed = True

    if changed:
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()


def create_workspace_invitation(workspace, actor_membership, data):
    raw_email = data.get("email")
    if not isinstance(raw_email, str) or not raw_email.strip():
        return None, "Email address is required", 400
    email = raw_email.strip().lower()
    if len(email) > 120 or not _EMAIL_REGEX.match(email):
        return None, "Please provide a valid email address", 400

    requested_role = data.get("role") or workspace.default_member_role or "member"
    if not isinstance(requested_role, str):
        return None, "Invalid role", 400
    requested_role = requested_role.strip().lower()

    if requested_role == "owner":
        return None, "Owner role cannot be assigned via invitation", 403
    if not can_assign_role(actor_membership.role, requested_role):
        return None, "You do not have permission to invite members with this role", 403

    message, msg_err = _validate_optional_text(data.get("message"), "Message", 300)
    if msg_err:
        return None, msg_err, 400

    raw_days = data.get("expires_in_days", DEFAULT_INVITATION_EXPIRY_DAYS)
    if isinstance(raw_days, bool):
        return None, "expires_in_days must be an integer", 400
    try:
        expires_in_days = int(raw_days)
    except (ValueError, TypeError):
        return None, "expires_in_days must be an integer", 400
    if expires_in_days < 1 or expires_in_days > MAX_INVITATION_EXPIRY_DAYS:
        return None, f"expires_in_days must be between 1 and {MAX_INVITATION_EXPIRY_DAYS}", 400

    expire_stale_invitations(workspace_id=workspace.id)

    target_user = User.query.filter_by(email=email).first()
    if target_user:
        existing_member = WorkspaceMember.query.filter_by(
            workspace_id=workspace.id,
            user_id=target_user.id,
            status="active",
        ).first()
        if existing_member:
            return None, "This user is already an active member of the workspace", 409

    existing_pending = WorkspaceInvitation.query.filter_by(
        workspace_id=workspace.id,
        email=email,
        status="pending",
    ).first()
    if existing_pending:
        return None, "A pending invitation already exists for this email", 409

    now = datetime.now(timezone.utc)
    raw_token = secrets.token_urlsafe(32)
    token_digest = hash_token_identifier(raw_token)
    invitation = WorkspaceInvitation(
        workspace_id=workspace.id,
        email=email,
        invited_user_id=target_user.id if target_user else None,
        invited_by=actor_membership.user_id,
        role=requested_role,
        token=token_digest,
        token_hash=token_digest,
        status="pending",
        message=message,
        expires_at=now + timedelta(days=expires_in_days),
        created_at=now,
    )
    db.session.add(invitation)

    record_workspace_activity(
        workspace.id,
        actor_membership.user_id,
        "invitation.sent",
        target_user_id=target_user.id if target_user else None,
        details={"email": email, "role": requested_role},
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to create workspace invitation", 500

    saved = (
        WorkspaceInvitation.query
        .options(selectinload(WorkspaceInvitation.inviter))
        .filter_by(id=invitation.id)
        .first()
    )
    return serialize_invitation(saved), None, 201


def list_workspace_invitations(workspace_id, status_filter="all"):
    expire_stale_invitations(workspace_id=workspace_id)

    all_invites = (
        WorkspaceInvitation.query
        .options(selectinload(WorkspaceInvitation.inviter))
        .filter_by(workspace_id=workspace_id)
        .order_by(WorkspaceInvitation.created_at.desc(), WorkspaceInvitation.id.desc())
        .all()
    )

    counts = {s: 0 for s in INVITATION_STATUSES}
    filtered = []
    for inv in all_invites:
        if inv.status in counts:
            counts[inv.status] += 1
        if not status_filter or status_filter == "all" or inv.status == status_filter:
            filtered.append(serialize_invitation(inv))

    return filtered, counts


def cancel_workspace_invitation(workspace, actor_membership, invitation_id):
    expire_stale_invitations(workspace_id=workspace.id)

    invitation = WorkspaceInvitation.query.filter_by(
        id=invitation_id,
        workspace_id=workspace.id,
    ).first()
    if not invitation:
        return None, "Invitation not found", 404

    if not can_assign_role(actor_membership.role, invitation.role):
        return None, "You do not have permission to cancel this invitation", 403

    if invitation.status != "pending":
        return None, f"Cannot cancel an invitation with status '{invitation.status}'", 400

    now = datetime.now(timezone.utc)
    invitation.status = "cancelled"
    invitation.responded_at = now
    invitation.updated_at = now

    record_workspace_activity(
        workspace.id,
        actor_membership.user_id,
        "invitation.cancelled",
        target_user_id=invitation.invited_user_id,
        details={"email": invitation.email, "role": invitation.role},
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to cancel invitation", 500

    saved = (
        WorkspaceInvitation.query
        .options(selectinload(WorkspaceInvitation.inviter))
        .filter_by(id=invitation.id)
        .first()
    )
    return serialize_invitation(saved), None, 200


def list_incoming_invitations_for_user(user, status_filter="pending"):
    normalized_email = (user.email or "").strip().lower()
    expire_stale_invitations(email=normalized_email)

    query = (
        WorkspaceInvitation.query
        .join(Workspace, WorkspaceInvitation.workspace_id == Workspace.id)
        .options(
            selectinload(WorkspaceInvitation.workspace),
            selectinload(WorkspaceInvitation.inviter),
        )
        .filter(
            Workspace.is_active.is_(True),
            WorkspaceInvitation.email == normalized_email,
        )
    )
    if status_filter and status_filter != "all":
        query = query.filter(WorkspaceInvitation.status == status_filter)

    invites = query.order_by(WorkspaceInvitation.created_at.desc(), WorkspaceInvitation.id.desc()).all()
    return [serialize_invitation(inv, include_workspace=True) for inv in invites]


def respond_to_workspace_invitation(user, invitation_id, decision):
    normalized_email = (user.email or "").strip().lower()
    invitation = (
        WorkspaceInvitation.query
        .options(selectinload(WorkspaceInvitation.workspace), selectinload(WorkspaceInvitation.inviter))
        .filter_by(id=invitation_id)
        .first()
    )
    if not invitation:
        return None, "Invitation not found", 404

    if invitation.email.lower() != normalized_email:
        return None, "You are not authorized to respond to this invitation", 403

    workspace = invitation.workspace
    if not workspace or not workspace.is_active:
        return None, "Workspace is no longer active", 404

    now = datetime.now(timezone.utc)
    if invitation.status == "expired":
        return None, "This invitation has expired", 410

    exp_utc = _as_utc(invitation.expires_at)
    if invitation.status == "pending" and exp_utc and exp_utc <= now:
        invitation.status = "expired"
        invitation.updated_at = now
        record_workspace_activity(
            workspace.id,
            invitation.invited_by,
            "invitation.expired",
            target_user_id=user.id,
            details={"email": invitation.email, "role": invitation.role},
        )
        db.session.commit()
        return None, "This invitation has expired", 410

    if invitation.status != "pending":
        return None, f"Invitation has already been {invitation.status}", 400

    if decision == "reject":
        invitation.status = "rejected"
        invitation.invited_user_id = user.id
        invitation.responded_at = now
        invitation.updated_at = now
        record_workspace_activity(
            workspace.id,
            user.id,
            "invitation.rejected",
            target_user_id=user.id,
            details={"email": user.email, "role": invitation.role},
        )
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            return None, "Failed to reject invitation", 500
        return {"invitation": serialize_invitation(invitation, include_workspace=True)}, None, 200

    # Accept invitation
    assigned_role = invitation.role if invitation.role in ("admin", "manager", "agent", "member") else "member"
    existing_member = WorkspaceMember.query.filter_by(
        workspace_id=workspace.id,
        user_id=user.id,
    ).first()
    if existing_member:
        existing_member.status = "active"
        if existing_member.role != "owner":
            existing_member.role = assigned_role
        existing_member.updated_at = now
        membership = existing_member
    else:
        membership = WorkspaceMember(
            workspace_id=workspace.id,
            user_id=user.id,
            role=assigned_role,
            status="active",
            joined_at=now,
        )
        db.session.add(membership)

    _ensure_user_in_default_channel(workspace.id, user.id, now=now)

    invitation.status = "accepted"
    invitation.invited_user_id = user.id
    invitation.responded_at = now
    invitation.updated_at = now

    record_workspace_activity(
        workspace.id,
        user.id,
        "invitation.accepted",
        target_user_id=user.id,
        details={"email": user.email, "role": membership.role},
    )

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to accept invitation", 500

    member_counts, channel_counts = get_workspace_counts_map([workspace.id])
    return {
        "invitation": serialize_invitation(invitation, include_workspace=True),
        "workspace": serialize_workspace(
            workspace,
            membership,
            member_count=member_counts.get(workspace.id, 0),
            channel_count=channel_counts.get(workspace.id, 0),
        ),
    }, None, 200


def list_workspace_activities(workspace_id, action_filter="", limit=50):
    capped_limit = max(1, min(int(limit or 50), 100))
    query = (
        WorkspaceActivity.query
        .options(
            selectinload(WorkspaceActivity.actor),
            selectinload(WorkspaceActivity.target_user),
        )
        .filter_by(workspace_id=workspace_id)
    )
    if action_filter:
        query = query.filter(WorkspaceActivity.action == action_filter.strip())

    entries = (
        query.order_by(WorkspaceActivity.created_at.desc(), WorkspaceActivity.id.desc())
        .limit(capped_limit)
        .all()
    )
    return [serialize_activity(item) for item in entries]


def list_workspace_conversations(workspace_id, current_user_id):
    conversations = (
        db.session.query(Conversation)
        .join(
            ConversationMember,
            Conversation.id == ConversationMember.conversation_id,
        )
        .options(
            selectinload(Conversation.members).selectinload(ConversationMember.user)
        )
        .filter(
            Conversation.workspace_id == workspace_id,
            ConversationMember.user_id == current_user_id,
        )
        .order_by(
            func.coalesce(Conversation.last_message_at, Conversation.created_at).desc(),
            Conversation.id.desc(),
        )
        .all()
    )

    conv_ids = [c.id for c in conversations]
    last_messages_by_conv = {}

    if conv_ids:
        latest_msg_ids_subq = (
            db.session.query(func.max(Message.id).label("max_id"))
            .filter(Message.conversation_id.in_(conv_ids))
            .group_by(Message.conversation_id)
            .subquery()
        )
        latest_messages = (
            Message.query.options(
                selectinload(Message.sender),
                selectinload(Message.conversation),
                selectinload(Message.receipts).selectinload(MessageReceipt.user),
            )
            .filter(Message.id.in_(db.select(latest_msg_ids_subq.c.max_id)))
            .all()
        )
        for msg in latest_messages:
            last_messages_by_conv[msg.conversation_id] = serialize_message(
                msg,
                include_sender_name=True,
            )

    result = []
    for conversation in conversations:
        participants = []
        current_membership = None
        for member in conversation.members:
            if member.user_id == current_user_id:
                current_membership = member
            user = member.user
            if user:
                participants.append({
                    "id": user.id,
                    "full_name": user.full_name,
                    "email": user.email,
                    "profile_picture": user.profile_picture,
                    "is_online": is_user_online(user.id),
                    "last_seen_at": (
                        user.last_seen_at.isoformat() if user.last_seen_at else None
                    ),
                })

        last_msg = last_messages_by_conv.get(conversation.id)
        last_activity = (
            conversation.last_message_at.isoformat()
            if conversation.last_message_at
            else (last_msg["created_at"] if last_msg else conversation.created_at.isoformat())
        )
        unread_count = compute_unread_count(
            conversation.id,
            current_user_id,
            current_membership.last_read_message_id if current_membership else None,
        )

        result.append({
            "conversation_id": conversation.id,
            "conversation_type": conversation.conversation_type,
            "workspace_id": conversation.workspace_id,
            "name": conversation.name,
            "created_at": conversation.created_at.isoformat(),
            "last_message_at": last_activity,
            "last_message": last_msg,
            "unread_count": unread_count,
            "participants": participants,
        })

    return result


def create_workspace_channel(workspace, creator_id, data):
    raw_name = data.get("name")
    if not isinstance(raw_name, str) or not raw_name.strip():
        return None, "Channel name is required", 400

    name = raw_name.strip()
    if len(name) > 80:
        return None, "Channel name cannot exceed 80 characters", 400

    raw_member_ids = data.get("member_ids", [])
    if not isinstance(raw_member_ids, list):
        return None, "member_ids must be a list", 400

    parsed_ids = []
    for uid in raw_member_ids:
        if isinstance(uid, bool):
            return None, "Invalid member ID", 400
        try:
            parsed = int(uid)
        except (ValueError, TypeError):
            return None, "Invalid member ID", 400
        if parsed != creator_id and parsed not in parsed_ids:
            parsed_ids.append(parsed)

    if parsed_ids:
        valid_ws_members = (
            WorkspaceMember.query
            .join(User, WorkspaceMember.user_id == User.id)
            .filter(
                WorkspaceMember.workspace_id == workspace.id,
                WorkspaceMember.user_id.in_(parsed_ids),
                WorkspaceMember.status == "active",
                User.is_active.is_(True),
            )
            .all()
        )
        if len(valid_ws_members) != len(parsed_ids):
            return None, "All channel members must belong to this workspace", 400

    now = datetime.now(timezone.utc)
    channel = Conversation(
        name=name,
        conversation_type="business",
        created_by=creator_id,
        workspace_id=workspace.id,
        created_at=now,
    )
    db.session.add(channel)
    db.session.flush()

    memberships = [
        ConversationMember(
            conversation_id=channel.id,
            user_id=creator_id,
            role="admin",
            joined_at=now,
        )
    ]
    for member_id in parsed_ids:
        memberships.append(
            ConversationMember(
                conversation_id=channel.id,
                user_id=member_id,
                role="member",
                joined_at=now,
            )
        )
    db.session.add_all(memberships)

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return None, "Failed to create workspace channel", 500

    return {
        "conversation_id": channel.id,
        "workspace_id": workspace.id,
        "name": channel.name,
        "conversation_type": channel.conversation_type,
        "created_at": channel.created_at.isoformat(),
    }, None, 201
