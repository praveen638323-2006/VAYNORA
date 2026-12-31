import { useState } from "react";
import {
  Activity,
  Ban,
  Clock,
  Mail,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import {
  canManageWorkspaceMember,
  formatActivityActionLabel,
  formatInvitationStatusLabel,
  formatWorkspaceRoleLabel,
  hasWorkspacePermission,
} from "../../utils/workspaceHelpers";

const INVITE_FILTER_TABS = [
  "all",
  "pending",
  "accepted",
  "rejected",
  "cancelled",
  "expired",
];

function formatShortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function describeActivityDetails(entry) {
  const d = entry?.details || {};
  switch (entry?.action) {
    case "invitation.sent":
      return `Invited ${d.email || "user"} as ${formatWorkspaceRoleLabel(d.role)}`;
    case "invitation.accepted":
      return `${d.email || "User"} joined as ${formatWorkspaceRoleLabel(d.role)}`;
    case "invitation.rejected":
      return `${d.email || "User"} declined the invitation`;
    case "invitation.cancelled":
      return `Cancelled invite for ${d.email || "user"}`;
    case "invitation.expired":
      return `Invite for ${d.email || "user"} expired`;
    case "member.added":
      return `Added ${d.email || "member"} as ${formatWorkspaceRoleLabel(d.role)}`;
    case "member.role_updated":
      return `Role changed from ${formatWorkspaceRoleLabel(d.old_role)} to ${formatWorkspaceRoleLabel(d.new_role)}`;
    case "member.removed":
      return `Removed ${d.email || "member"} (was ${formatWorkspaceRoleLabel(d.previous_role)})`;
    case "workspace.settings.updated":
      return `Updated settings for ${d.workspace_name || "workspace"}`;
    case "workspace.created":
      return `Created ${d.workspace_name || "workspace"}`;
    default:
      return "";
  }
}

function TeamManagementSection({
  activeWorkspace,
  currentUserId,
  workspaceMembers = [],
  workspaceInvitations = [],
  invitationCounts = {},
  workspaceActivities = [],
  roleCatalog = [],
  memberSearch = "",
  memberRoleFilter = "",
  invitationStatusFilter = "all",
  workspaceActionLoading = false,
  onMemberSearchChange,
  onMemberRoleFilterChange,
  onInvitationStatusFilterChange,
  onSendInvitation,
  onAddMemberDirect,
  onCancelInvitation,
  onUpdateMemberRole,
  onRemoveMember,
}) {
  const canInvite = hasWorkspacePermission(activeWorkspace, "workspace.members.invite");
  const canManageMembers = hasWorkspacePermission(
    activeWorkspace,
    "workspace.members.manage"
  );
  const canAssignRoles = hasWorkspacePermission(
    activeWorkspace,
    "workspace.roles.assign"
  );
  const canReadInvitations = hasWorkspacePermission(
    activeWorkspace,
    "workspace.invitations.read"
  );
  const canManageInvitations = hasWorkspacePermission(
    activeWorkspace,
    "workspace.invitations.manage"
  );
  const canReadActivity = hasWorkspacePermission(
    activeWorkspace,
    "workspace.activity.read"
  );

  const assignableRoles = activeWorkspace?.assignable_roles || [];
  const defaultRoleOption =
    assignableRoles.includes(activeWorkspace?.settings?.default_member_role)
      ? activeWorkspace.settings.default_member_role
      : assignableRoles[assignableRoles.length - 1] || "member";

  const [inviteMode, setInviteMode] = useState("invite");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState(defaultRoleOption);
  const [inviteDays, setInviteDays] = useState(7);
  const [inviteMessage, setInviteMessage] = useState("");

  const effectiveRole = assignableRoles.includes(inviteRole)
    ? inviteRole
    : defaultRoleOption;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanedEmail = inviteEmail.trim().toLowerCase();
    if (!cleanedEmail) return;

    const ok =
      inviteMode === "direct" && canManageMembers
        ? await onAddMemberDirect(activeWorkspace.id, {
            email: cleanedEmail,
            role: effectiveRole,
          })
        : await onSendInvitation(activeWorkspace.id, {
            email: cleanedEmail,
            role: effectiveRole,
            expires_in_days: Number(inviteDays) || 7,
            message: inviteMessage.trim() || null,
          });

    if (ok) {
      setInviteEmail("");
      setInviteMessage("");
    }
  };

  return (
    <div className="vn-ws-members-stack">
      {(canInvite || canManageMembers) && assignableRoles.length > 0 && (
        <section className="vn-card vn-settings-section">
          <div className="vn-ws-team-card-head">
            <div className="vn-settings-heading">
              <UserPlus size={18} color="var(--brand-soft)" />
              <div>
                <h2>Invite or Add Team Members</h2>
                <p>
                  Send email invitations with expiration or directly add existing
                  VAYNORA accounts under your RBAC authority.
                </p>
              </div>
            </div>

            {canManageMembers && (
              <div className="vn-ws-mode-switch" role="group" aria-label="Member addition mode">
                <button
                  type="button"
                  className={`vn-ws-mode-btn ${inviteMode === "invite" ? "active" : ""}`}
                  onClick={() => setInviteMode("invite")}
                >
                  Email Invite
                </button>
                <button
                  type="button"
                  className={`vn-ws-mode-btn ${inviteMode === "direct" ? "active" : ""}`}
                  onClick={() => setInviteMode("direct")}
                >
                  Direct Add
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="vn-ws-invite-form">
            <div className="vn-ws-form-row">
              <div className="vn-auth-field">
                <label htmlFor="team-invite-email">Member email address</label>
                <input
                  id="team-invite-email"
                  type="email"
                  placeholder="colleague@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  maxLength={120}
                  required
                  className="vn-auth-input"
                />
              </div>

              <div className="vn-auth-field">
                <label htmlFor="team-invite-role">Assigned RBAC role</label>
                <select
                  id="team-invite-role"
                  value={effectiveRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="vn-auth-input"
                >
                  {assignableRoles.map((r) => (
                    <option key={r} value={r}>
                      {formatWorkspaceRoleLabel(r)}
                    </option>
                  ))}
                </select>
              </div>

              {inviteMode === "invite" && (
                <div className="vn-auth-field">
                  <label htmlFor="team-invite-expiry">Expires in</label>
                  <select
                    id="team-invite-expiry"
                    value={inviteDays}
                    onChange={(e) => setInviteDays(Number(e.target.value))}
                    className="vn-auth-input"
                  >
                    <option value={3}>3 days</option>
                    <option value={7}>7 days</option>
                    <option value={14}>14 days</option>
                    <option value={30}>30 days</option>
                  </select>
                </div>
              )}
            </div>

            {inviteMode === "invite" && (
              <div className="vn-auth-field">
                <label htmlFor="team-invite-note">Welcome note (optional)</label>
                <input
                  id="team-invite-note"
                  type="text"
                  placeholder="Join our workspace operations team..."
                  value={inviteMessage}
                  onChange={(e) => setInviteMessage(e.target.value)}
                  maxLength={300}
                  className="vn-auth-input"
                />
              </div>
            )}

            <div>
              <Button
                type="submit"
                size="sm"
                disabled={workspaceActionLoading || !inviteEmail.trim()}
              >
                <Mail size={15} />
                <span>
                  {workspaceActionLoading
                    ? "Processing..."
                    : inviteMode === "direct"
                    ? "Add Team Member"
                    : "Send Invitation"}
                </span>
              </Button>
            </div>
          </form>
        </section>
      )}

      {/* Team Directory with Search & Role Filtering */}
      <section className="vn-card vn-settings-section">
        <div className="vn-ws-team-card-head">
          <div className="vn-settings-heading">
            <Users size={18} color="var(--brand-soft)" />
            <div>
              <h2>Team Members ({workspaceMembers.length})</h2>
              <p>
                Search members, filter by RBAC role, and manage workspace
                permissions.
              </p>
            </div>
          </div>

          <div className="vn-ws-filter-bar">
            <div className="vn-search-box vn-ws-search-input">
              <Search size={14} />
              <input
                type="text"
                placeholder="Search name or email..."
                value={memberSearch}
                onChange={(e) => onMemberSearchChange(e.target.value)}
                aria-label="Search workspace members"
              />
            </div>

            <select
              aria-label="Filter members by role"
              value={memberRoleFilter}
              onChange={(e) => onMemberRoleFilterChange(e.target.value)}
              className="vn-ws-select vn-ws-role-filter"
            >
              <option value="">All Roles</option>
              <option value="owner">Owner</option>
              <option value="admin">Admin</option>
              <option value="manager">Manager</option>
              <option value="agent">Agent</option>
              <option value="member">Member</option>
            </select>
          </div>
        </div>

        <div className="vn-ws-members-list">
          {workspaceMembers.length === 0 ? (
            <p className="vn-modal-status-note">
              No workspace members match your current filter.
            </p>
          ) : (
            workspaceMembers.map((member) => {
              const isSelf = Number(member.id) === Number(currentUserId);
              const canManageTarget =
                !isSelf &&
                canManageWorkspaceMember(
                  activeWorkspace.role,
                  member.role,
                  member.is_owner
                );
              const canEditRole = canAssignRoles && canManageTarget;
              const canRemove = canManageMembers && canManageTarget;

              return (
                <div key={member.id} className="vn-ws-member-card">
                  <Avatar
                    name={member.full_name}
                    src={member.profile_picture}
                    size={40}
                  />
                  <div className="vn-member-info">
                    <strong>
                      {member.full_name}
                      {isSelf ? " (You)" : ""}
                    </strong>
                    <small>
                      {member.email}
                      {member.joined_at
                        ? ` · Joined ${formatShortDate(member.joined_at)}`
                        : ""}
                    </small>
                  </div>

                  <div className="vn-ws-member-actions">
                    {member.is_owner && (
                      <span className="vn-conv-badge">Primary Owner</span>
                    )}

                    {canEditRole ? (
                      <select
                        aria-label={`Change role for ${member.full_name}`}
                        value={member.role}
                        disabled={workspaceActionLoading}
                        onChange={(e) =>
                          onUpdateMemberRole(
                            activeWorkspace.id,
                            member.id,
                            e.target.value
                          )
                        }
                        className="vn-ws-inline-role-select"
                      >
                        {assignableRoles.map((r) => (
                          <option key={r} value={r}>
                            {formatWorkspaceRoleLabel(r)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="vn-ws-role-badge">
                        {formatWorkspaceRoleLabel(member.role)}
                      </span>
                    )}

                    {canRemove && (
                      <button
                        type="button"
                        className="vn-icon-btn vn-icon-btn--danger"
                        title={`Remove ${member.full_name}`}
                        aria-label={`Remove ${member.full_name}`}
                        disabled={workspaceActionLoading}
                        onClick={() =>
                          onRemoveMember(activeWorkspace.id, member)
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Invitations Lifecycle Tracker */}
      {canReadInvitations && (
        <section className="vn-card vn-settings-section">
          <div className="vn-ws-team-card-head">
            <div className="vn-settings-heading">
              <Clock size={18} color="var(--accent-cyan)" />
              <div>
                <h2>Workspace Invitations</h2>
                <p>
                  Track pending, accepted, rejected, cancelled, and expired email
                  invitations.
                </p>
              </div>
            </div>
          </div>

          <div className="vn-ws-invite-filter-pills" role="tablist" aria-label="Filter invitations by status">
            {INVITE_FILTER_TABS.map((statusKey) => {
              const count =
                statusKey === "all"
                  ? Object.values(invitationCounts).reduce((a, b) => a + b, 0)
                  : Number(invitationCounts[statusKey] || 0);
              return (
                <button
                  key={statusKey}
                  type="button"
                  role="tab"
                  aria-selected={invitationStatusFilter === statusKey}
                  className={`vn-ws-filter-pill ${
                    invitationStatusFilter === statusKey ? "active" : ""
                  }`}
                  onClick={() => onInvitationStatusFilterChange(statusKey)}
                >
                  <span>
                    {statusKey === "all"
                      ? "All"
                      : formatInvitationStatusLabel(statusKey)}
                  </span>
                  <span className="vn-ws-tab-count">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="vn-ws-members-list">
            {workspaceInvitations.length === 0 ? (
              <p className="vn-modal-status-note">
                No invitations in this category.
              </p>
            ) : (
              workspaceInvitations.map((inv) => {
                const canCancel =
                  canManageInvitations &&
                  inv.status === "pending" &&
                  canManageWorkspaceMember(activeWorkspace.role, inv.role);

                return (
                  <div key={inv.id} className="vn-ws-member-card">
                    <div className="vn-ws-channel-icon" aria-hidden="true">
                      <Mail size={15} />
                    </div>
                    <div className="vn-member-info">
                      <strong>{inv.email}</strong>
                      <small>
                        Invited by {inv.inviter_name || "Admin"} ·{" "}
                        {inv.status === "pending"
                          ? `Expires ${formatShortDate(inv.expires_at)}`
                          : `Updated ${formatDateTime(
                              inv.responded_at || inv.created_at
                            )}`}
                      </small>
                    </div>
                    <div className="vn-ws-member-actions">
                      <span className="vn-ws-role-badge">
                        {formatWorkspaceRoleLabel(inv.role)}
                      </span>
                      <span
                        className={`vn-ws-status-pill vn-ws-status-pill--${inv.status}`}
                      >
                        {formatInvitationStatusLabel(inv.status)}
                      </span>
                      {canCancel && (
                        <button
                          type="button"
                          className="vn-icon-btn vn-icon-btn--danger"
                          title={`Cancel invitation for ${inv.email}`}
                          aria-label={`Cancel invitation for ${inv.email}`}
                          disabled={workspaceActionLoading}
                          onClick={() =>
                            onCancelInvitation(activeWorkspace.id, inv.id)
                          }
                        >
                          <Ban size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* Workspace Audit Activity History */}
      {canReadActivity && (
        <section className="vn-card vn-settings-section">
          <div className="vn-settings-heading">
            <Activity size={18} color="var(--brand-soft)" />
            <div>
              <h2>Workspace Activity History</h2>
              <p>
                Auditable log of membership, invitation, role, and governance
                updates.
              </p>
            </div>
          </div>

          <div className="vn-ws-activity-list">
            {workspaceActivities.length === 0 ? (
              <p className="vn-modal-status-note">No activity recorded yet.</p>
            ) : (
              workspaceActivities.slice(0, 20).map((entry) => (
                <div key={entry.id} className="vn-ws-activity-row">
                  <div className="vn-ws-activity-meta">
                    <strong>{formatActivityActionLabel(entry.action)}</strong>
                    <small>
                      {describeActivityDetails(entry)}
                      {entry.actor?.full_name
                        ? ` · by ${entry.actor.full_name}`
                        : ""}
                    </small>
                  </div>
                  <span className="vn-conv-time">
                    {formatDateTime(entry.created_at)}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* Canonical 5-Role RBAC Reference */}
      {roleCatalog.length > 0 && (
        <section className="vn-card vn-settings-section">
          <div className="vn-settings-heading">
            <ShieldCheck size={18} color="var(--accent-cyan)" />
            <div>
              <h2>Workspace RBAC Role Hierarchy</h2>
              <p>
                Five-tier role hierarchy enforced on every workspace endpoint.
              </p>
            </div>
          </div>

          <div className="vn-ws-role-grid">
            {roleCatalog.map((entry) => (
              <div key={entry.role} className="vn-ws-role-card">
                <div className="vn-ws-role-card-head">
                  <strong>{formatWorkspaceRoleLabel(entry.role)}</strong>
                  <span>{entry.permissions.length} permissions</span>
                </div>
                <p>{entry.description}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default TeamManagementSection;
