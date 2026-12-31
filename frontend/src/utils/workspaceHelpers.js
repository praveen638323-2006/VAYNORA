export const ACTIVE_WORKSPACE_STORAGE_PREFIX = "vaynora_active_workspace_";

export const INDUSTRY_OPTIONS = [
  "SaaS & Technology",
  "Consulting & Services",
  "E-Commerce & Retail",
  "Customer Support",
  "Finance & Operations",
  "Healthcare",
  "Education",
  "Media & Design",
  "Other",
];

export const TIMEZONE_OPTIONS = [
  "UTC",
  "Asia/Kolkata",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Australia/Sydney",
];

const ROLE_LABELS = {
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  agent: "Agent",
  member: "Member",
};

const ROLE_RANKS = {
  owner: 5,
  admin: 4,
  manager: 3,
  agent: 2,
  member: 1,
};

const ACTIVITY_LABELS = {
  "workspace.created": "Workspace created",
  "workspace.settings.updated": "Workspace settings updated",
  "invitation.sent": "Invitation sent",
  "invitation.accepted": "Invitation accepted",
  "invitation.rejected": "Invitation rejected",
  "invitation.cancelled": "Invitation cancelled",
  "invitation.expired": "Invitation expired",
  "member.added": "Member added",
  "member.role_updated": "Role updated",
  "member.removed": "Member removed",
};

const INVITATION_STATUS_LABELS = {
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
};

export function getActiveWorkspaceStorageKey(userId) {
  return `${ACTIVE_WORKSPACE_STORAGE_PREFIX}${userId || "anon"}`;
}

export function readStoredWorkspaceId(userId) {
  if (!userId || typeof globalThis.localStorage === "undefined") return null;
  try {
    const raw = globalThis.localStorage.getItem(getActiveWorkspaceStorageKey(userId));
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredWorkspaceId(userId, workspaceId) {
  if (!userId || typeof globalThis.localStorage === "undefined") return;
  try {
    const key = getActiveWorkspaceStorageKey(userId);
    if (workspaceId == null) {
      globalThis.localStorage.removeItem(key);
    } else {
      globalThis.localStorage.setItem(key, String(workspaceId));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearStoredWorkspaceId(userId) {
  saveStoredWorkspaceId(userId, null);
}

export function resolveActiveWorkspace(workspaces = [], preferredWorkspaceId = null) {
  if (!Array.isArray(workspaces) || workspaces.length === 0) {
    return null;
  }
  if (preferredWorkspaceId != null) {
    const matched = workspaces.find(
      (ws) => Number(ws.id) === Number(preferredWorkspaceId)
    );
    if (matched) return matched;
  }
  return workspaces[0];
}

export function hasWorkspacePermission(workspace, permission) {
  if (!workspace || !Array.isArray(workspace.permissions)) return false;
  return workspace.permissions.includes(permission);
}

export function formatWorkspaceRoleLabel(role) {
  if (!role) return "Member";
  return ROLE_LABELS[role] || String(role).charAt(0).toUpperCase() + String(role).slice(1);
}

export function canManageWorkspaceMember(actorRole, targetRole, isOwner = false) {
  if (isOwner || targetRole === "owner") return false;
  const actorRank = ROLE_RANKS[actorRole] || 0;
  if (actorRank < ROLE_RANKS.manager) return false;
  return actorRank > (ROLE_RANKS[targetRole] || 0);
}

export function formatActivityActionLabel(action) {
  return ACTIVITY_LABELS[action] || String(action || "Activity").replace(".", " ");
}

export function formatInvitationStatusLabel(status) {
  return INVITATION_STATUS_LABELS[status] || String(status || "Unknown");
}

export function formatWorkspaceChannel(channel) {
  if (!channel) return null;
  const name = channel.name || "Channel";
  return {
    ...channel,
    name,
    avatar: name.trim().charAt(0).toUpperCase() || "#",
    type: channel.conversation_type || "business",
    unread_count: Number(channel.unread_count || 0),
  };
}

export function separatePersonalConversations(conversations = []) {
  return (conversations || []).filter((conv) => conv?.workspace_id == null);
}

export function separateWorkspaceChannels(conversations = [], workspaceId) {
  if (!workspaceId) return [];
  return (conversations || []).filter(
    (conv) => Number(conv?.workspace_id) === Number(workspaceId)
  );
}
