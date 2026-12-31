from extensions import db
from models import Conversation, ConversationMember, User, Workspace, WorkspaceMember

WORKSPACE_ROLES = ("owner", "admin", "manager", "agent", "member")
ASSIGNABLE_DEFAULT_ROLES = ("member", "agent")
ASSIGNABLE_TEAM_ROLES = ("admin", "manager", "agent", "member")

ROLE_RANK = {
    "owner": 5,
    "admin": 4,
    "manager": 3,
    "agent": 2,
    "member": 1,
}

WORKSPACE_ROLE_DESCRIPTIONS = {
    "owner": "Full ownership of workspace lifecycle, RBAC governance, settings, team management, and business channels.",
    "admin": "Administrative control over workspace settings, managers/agents/members, invitations, and audit history.",
    "manager": "Coordinates team operations, invites operational roles (agent/member), views audit history, and manages channels.",
    "agent": "Handles business communications and creates business workspace channels.",
    "member": "Standard workspace member with read access and configurable channel creation permissions.",
}

WORKSPACE_ROLE_PERMISSIONS = {
    "owner": (
        "workspace.read",
        "workspace.update",
        "workspace.settings.update",
        "workspace.delete",
        "workspace.members.read",
        "workspace.members.invite",
        "workspace.members.manage",
        "workspace.roles.assign",
        "workspace.invitations.read",
        "workspace.invitations.manage",
        "workspace.activity.read",
        "workspace.conversations.read",
        "workspace.conversations.create",
        "workspace.inbox.manage",
        "workspace.notes.read",
        "workspace.notes.write",
        "workspace.tasks.read",
        "workspace.tasks.manage",
        "workspace.approvals.read",
        "workspace.approvals.create",
        "workspace.approvals.decide",
        "workspace.crm.read",
        "workspace.crm.manage",
        "workspace.tags.manage",
        "workspace.templates.read",
        "workspace.templates.manage",
    ),
    "admin": (
        "workspace.read",
        "workspace.update",
        "workspace.settings.update",
        "workspace.members.read",
        "workspace.members.invite",
        "workspace.members.manage",
        "workspace.roles.assign",
        "workspace.invitations.read",
        "workspace.invitations.manage",
        "workspace.activity.read",
        "workspace.conversations.read",
        "workspace.conversations.create",
        "workspace.inbox.manage",
        "workspace.notes.read",
        "workspace.notes.write",
        "workspace.tasks.read",
        "workspace.tasks.manage",
        "workspace.approvals.read",
        "workspace.approvals.create",
        "workspace.approvals.decide",
        "workspace.crm.read",
        "workspace.crm.manage",
        "workspace.tags.manage",
        "workspace.templates.read",
        "workspace.templates.manage",
    ),
    "manager": (
        "workspace.read",
        "workspace.members.read",
        "workspace.members.invite",
        "workspace.invitations.read",
        "workspace.invitations.manage",
        "workspace.activity.read",
        "workspace.conversations.read",
        "workspace.conversations.create",
        "workspace.inbox.manage",
        "workspace.notes.read",
        "workspace.notes.write",
        "workspace.tasks.read",
        "workspace.tasks.manage",
        "workspace.approvals.read",
        "workspace.approvals.create",
        "workspace.approvals.decide",
        "workspace.crm.read",
        "workspace.crm.manage",
        "workspace.tags.manage",
        "workspace.templates.read",
        "workspace.templates.manage",
    ),
    "agent": (
        "workspace.read",
        "workspace.members.read",
        "workspace.conversations.read",
        "workspace.conversations.create",
        "workspace.inbox.manage",
        "workspace.notes.read",
        "workspace.notes.write",
        "workspace.tasks.read",
        "workspace.tasks.manage",
        "workspace.approvals.read",
        "workspace.approvals.create",
        "workspace.crm.read",
        "workspace.crm.manage",
        "workspace.templates.read",
    ),
    "member": (
        "workspace.read",
        "workspace.members.read",
        "workspace.conversations.read",
        "workspace.notes.read",
        "workspace.notes.write",
        "workspace.tasks.read",
        "workspace.tasks.manage",
        "workspace.approvals.read",
        "workspace.approvals.create",
        "workspace.crm.read",
        "workspace.templates.read",
    ),
}


def get_effective_permissions(role, workspace=None):
    """Return sorted permissions granted to a workspace role."""
    base = set(WORKSPACE_ROLE_PERMISSIONS.get(role, ()))
    if (
        role == "member"
        and workspace is not None
        and getattr(workspace, "allow_member_channel_creation", False)
    ):
        base.add("workspace.conversations.create")
    return sorted(base)


def has_workspace_permission(role, permission, workspace=None):
    """Check whether a role holds a specific workspace permission."""
    return permission in get_effective_permissions(role, workspace=workspace)


def can_assign_role(actor_role, requested_role):
    """Prevent privilege escalation and manual assignment of owner role."""
    if requested_role not in ASSIGNABLE_TEAM_ROLES:
        return False
    return ROLE_RANK.get(actor_role, 0) > ROLE_RANK.get(requested_role, 0)


def can_manage_member(actor_role, target_role):
    """Ensure only strictly higher-ranked roles can manage a member, never owner."""
    if target_role == "owner":
        return False
    return ROLE_RANK.get(actor_role, 0) > ROLE_RANK.get(target_role, 0)


def get_assignable_roles_for(actor_role):
    """Return team roles that actor_role is permitted to invite or assign."""
    return [role for role in ASSIGNABLE_TEAM_ROLES if can_assign_role(actor_role, role)]


def get_workspace_membership(workspace_id, user_id):
    """Validate active user, active workspace, and active workspace membership."""
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, None, "User account is unavailable or inactive", 403

    workspace = db.session.get(Workspace, workspace_id)
    if not workspace or not workspace.is_active:
        return None, None, "Workspace not found", 404

    membership = WorkspaceMember.query.filter_by(
        workspace_id=workspace_id,
        user_id=user_id,
    ).first()
    if not membership or membership.status != "active":
        return None, None, "You do not have access to this workspace", 403

    return workspace, membership, None, None


def require_workspace_permission(workspace_id, user_id, permission):
    """Enforce active workspace membership and RBAC permission."""
    workspace, membership, err_msg, status_code = get_workspace_membership(
        workspace_id, user_id
    )
    if err_msg:
        return None, None, err_msg, status_code

    if not has_workspace_permission(membership.role, permission, workspace=workspace):
        return None, None, "You do not have permission to perform this action", 403

    return workspace, membership, None, None


def verify_conversation_access(conversation_id, user_id):
    """
    Validate user membership in a conversation AND enforce workspace isolation
    whenever the conversation belongs to a business workspace.
    """
    conversation = db.session.get(Conversation, conversation_id)
    if not conversation:
        return None, None, "Conversation not found", 404

    conv_membership = ConversationMember.query.filter_by(
        conversation_id=conversation_id,
        user_id=user_id,
    ).first()
    if not conv_membership:
        return None, None, "You are not a member of this conversation", 403

    if conversation.workspace_id is not None:
        workspace = db.session.get(Workspace, conversation.workspace_id)
        if not workspace or not workspace.is_active:
            return None, None, "Workspace is unavailable", 403

        ws_membership = WorkspaceMember.query.filter_by(
            workspace_id=conversation.workspace_id,
            user_id=user_id,
        ).first()
        if not ws_membership or ws_membership.status != "active":
            return None, None, "You do not have access to this workspace conversation", 403

    return conversation, conv_membership, None, None


def get_role_catalog():
    """Return canonical RBAC role definitions for API consumers."""
    return [
        {
            "role": role,
            "rank": ROLE_RANK[role],
            "description": WORKSPACE_ROLE_DESCRIPTIONS[role],
            "permissions": list(WORKSPACE_ROLE_PERMISSIONS[role]),
        }
        for role in WORKSPACE_ROLES
    ]
