import { useState } from "react";
import {
  ArrowLeftRight,
  BriefcaseBusiness,
  Building2,
  Check,
  CheckCircle2,
  Hash,
  Lock,
  Mail,
  Plus,
  Send,
  Settings2,
  ShieldCheck,
  X,
} from "lucide-react";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import TeamManagementSection from "../business/TeamManagementSection";
import SmartInboxSection from "../business/SmartInboxSection";
import WorkspaceCrmSection from "../business/WorkspaceCrmSection";
import WorkspaceTasksSection from "../business/WorkspaceTasksSection";
import WorkspaceApprovalsSection from "../business/WorkspaceApprovalsSection";
import WorkspaceTemplatesSection from "../business/WorkspaceTemplatesSection";
import WorkspaceAnalyticsSection from "../business/WorkspaceAnalyticsSection";
import {
  formatMessageTime,
  formatTypingLabel,
} from "../../utils/chatHelpers";
import {
  INDUSTRY_OPTIONS,
  TIMEZONE_OPTIONS,
  formatWorkspaceChannel,
  formatWorkspaceRoleLabel,
  hasWorkspacePermission,
} from "../../utils/workspaceHelpers";

const SUB_TABS = [
  { id: "overview", label: "Overview" },
  { id: "inbox", label: "Smart Inbox" },
  { id: "crm", label: "Customer CRM" },
  { id: "channels", label: "Business Channels" },
  { id: "tasks", label: "Tasks" },
  { id: "approvals", label: "Approvals" },
  { id: "templates", label: "Templates" },
  { id: "analytics", label: "Analytics & SLA" },
  { id: "members", label: "Team & RBAC" },
  { id: "settings", label: "Workspace Settings" },
];

function IncomingInvitationsSection({
  invitations = [],
  loading = false,
  onAccept,
  onReject,
}) {
  if (!invitations || invitations.length === 0) return null;

  return (
    <section
      className="vn-card vn-ws-incoming-invites"
      aria-label="Pending workspace invitations"
    >
      <div className="vn-settings-heading">
        <Mail size={18} color="var(--accent-cyan)" />
        <div>
          <h2>Pending Workspace Invitations ({invitations.length})</h2>
          <p>
            You have been invited to join the following business workspaces.
          </p>
        </div>
      </div>

      <div className="vn-ws-members-list">
        {invitations.map((inv) => (
          <div key={inv.id} className="vn-ws-member-card">
            <div className="vn-ws-channel-icon" aria-hidden="true">
              <BriefcaseBusiness size={16} />
            </div>
            <div className="vn-member-info">
              <strong>{inv.workspace?.name || "Business Workspace"}</strong>
              <small>
                Role: {formatWorkspaceRoleLabel(inv.role)} · Invited by{" "}
                {inv.inviter_name || inv.inviter_email || "Workspace Admin"}
                {inv.message ? ` — "${inv.message}"` : ""}
              </small>
            </div>
            <div className="vn-ws-member-actions">
              <Button
                type="button"
                size="sm"
                disabled={loading}
                onClick={() => onAccept(inv.id)}
              >
                <Check size={14} />
                <span>Accept</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={() => onReject(inv.id)}
              >
                <X size={14} />
                <span>Decline</span>
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function WorkspaceSettingsForm({ workspace, onSaveSettings, saving }) {
  const canEdit = hasWorkspacePermission(workspace, "workspace.settings.update");
  const [formState, setFormState] = useState({
    name: workspace?.name || "",
    description: workspace?.description || "",
    industry: workspace?.industry || "",
    business_email: workspace?.business_email || "",
    website: workspace?.website || "",
    timezone: workspace?.timezone || "UTC",
    default_member_role: workspace?.settings?.default_member_role || "member",
    allow_member_channel_creation: Boolean(
      workspace?.settings?.allow_member_channel_creation ?? true
    ),
    require_approval_for_external: Boolean(
      workspace?.settings?.require_approval_for_external ?? false
    ),
  });
  const [formError, setFormError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canEdit) return;
    setFormError("");

    if (formState.name.trim().length < 2) {
      setFormError("Workspace name must be at least 2 characters.");
      return;
    }

    const ok = await onSaveSettings(workspace.id, {
      name: formState.name.trim(),
      description: formState.description.trim(),
      industry: formState.industry.trim(),
      business_email: formState.business_email.trim(),
      website: formState.website.trim(),
      timezone: formState.timezone || "UTC",
      settings: {
        default_member_role: formState.default_member_role,
        allow_member_channel_creation: formState.allow_member_channel_creation,
        require_approval_for_external: formState.require_approval_for_external,
      },
    });
    if (!ok) {
      setFormError("Please verify your settings inputs and try again.");
    }
  };

  return (
    <section className="vn-card vn-settings-section">
      <div className="vn-settings-heading">
        <Settings2 size={18} color="var(--brand-soft)" />
        <div>
          <h2>Workspace Profile &amp; Governance Settings</h2>
          <p>
            Configure business identity, default RBAC member role, and channel
            governance for <strong>{workspace.name}</strong>.
          </p>
        </div>
      </div>

      {!canEdit && (
        <div className="vn-ws-readonly-banner" role="status">
          <Lock size={15} />
          <span>
            Your role ({formatWorkspaceRoleLabel(workspace.role)}) has read-only
            access. Only Owners and Admins can modify workspace settings.
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="vn-ws-settings-form">
        <div className="vn-ws-form-row">
          <div className="vn-auth-field">
            <label htmlFor="ws-settings-name">Workspace name</label>
            <input
              id="ws-settings-name"
              type="text"
              value={formState.name}
              disabled={!canEdit}
              maxLength={120}
              onChange={(e) =>
                setFormState((prev) => ({ ...prev, name: e.target.value }))
              }
              className="vn-auth-input"
            />
          </div>

          <div className="vn-auth-field">
            <label htmlFor="ws-settings-industry">Industry</label>
            <select
              id="ws-settings-industry"
              value={formState.industry}
              disabled={!canEdit}
              onChange={(e) =>
                setFormState((prev) => ({ ...prev, industry: e.target.value }))
              }
              className="vn-auth-input"
            >
              <option value="">Unspecified</option>
              {INDUSTRY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="vn-ws-form-row">
          <div className="vn-auth-field">
            <label htmlFor="ws-settings-email">Business email</label>
            <input
              id="ws-settings-email"
              type="email"
              placeholder="operations@company.com"
              value={formState.business_email}
              disabled={!canEdit}
              maxLength={120}
              onChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  business_email: e.target.value,
                }))
              }
              className="vn-auth-input"
            />
          </div>

          <div className="vn-auth-field">
            <label htmlFor="ws-settings-website">Website</label>
            <input
              id="ws-settings-website"
              type="url"
              placeholder="https://company.com"
              value={formState.website}
              disabled={!canEdit}
              maxLength={255}
              onChange={(e) =>
                setFormState((prev) => ({ ...prev, website: e.target.value }))
              }
              className="vn-auth-input"
            />
          </div>
        </div>

        <div className="vn-ws-form-row">
          <div className="vn-auth-field">
            <label htmlFor="ws-settings-timezone">Timezone</label>
            <select
              id="ws-settings-timezone"
              value={formState.timezone}
              disabled={!canEdit}
              onChange={(e) =>
                setFormState((prev) => ({ ...prev, timezone: e.target.value }))
              }
              className="vn-auth-input"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="vn-auth-field">
            <label htmlFor="ws-settings-default-role">
              Default role for new members
            </label>
            <select
              id="ws-settings-default-role"
              value={formState.default_member_role}
              disabled={!canEdit}
              onChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  default_member_role: e.target.value,
                }))
              }
              className="vn-auth-input"
            >
              <option value="member">Member (Standard)</option>
              <option value="agent">Agent (Operations)</option>
            </select>
          </div>
        </div>

        <div className="vn-auth-field">
          <label htmlFor="ws-settings-description">Description</label>
          <textarea
            id="ws-settings-description"
            rows={3}
            value={formState.description}
            disabled={!canEdit}
            maxLength={500}
            onChange={(e) =>
              setFormState((prev) => ({ ...prev, description: e.target.value }))
            }
            className="vn-auth-input vn-textarea"
          />
        </div>

        <div className="vn-ws-toggle-list">
          <label className="vn-auth-checkbox">
            <input
              type="checkbox"
              checked={formState.allow_member_channel_creation}
              disabled={!canEdit}
              onChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  allow_member_channel_creation: e.target.checked,
                }))
              }
            />
            <span>Allow standard workspace members to create business channels</span>
          </label>

          <label className="vn-auth-checkbox">
            <input
              type="checkbox"
              checked={formState.require_approval_for_external}
              disabled={!canEdit}
              onChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  require_approval_for_external: e.target.checked,
                }))
              }
            />
            <span>Require owner/admin approval for external business requests</span>
          </label>
        </div>

        {formError && (
          <p role="alert" className="vn-auth-alert vn-auth-alert--error">
            {formError}
          </p>
        )}

        {canEdit && (
          <div>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving Settings..." : "Save Workspace Settings"}
            </Button>
          </div>
        )}
      </form>
    </section>
  );
}

function BusinessWorkspaceView({
  user,
  workspaces,
  activeWorkspace,
  roleCatalog = [],
  workspaceLoading,
  workspaceActionLoading,
  workspaceConversations = [],
  workspaceMembers = [],
  workspaceInvitations = [],
  invitationCounts = {},
  workspaceActivities = [],
  incomingInvitations = [],
  memberSearch = "",
  memberRoleFilter = "",
  invitationStatusFilter = "all",
  activeWorkspaceChannelId,
  messagesByChat = {},
  typingByChat = {},
  workspaceViewersByChat = {},
  onSwitchWorkspace,
  onOpenCreateWorkspace,
  onEnableBusinessAccount,
  onSaveWorkspaceSettings,
  onCreateWorkspaceChannel,
  onSelectWorkspaceChannel,
  onSendWorkspaceMessage,
  onWorkspaceTyping,
  onReturnToPersonal,
  onAcceptIncomingInvitation,
  onRejectIncomingInvitation,
  onMemberSearchChange,
  onMemberRoleFilterChange,
  onInvitationStatusFilterChange,
  onSendInvitation,
  onAddMemberDirect,
  onCancelInvitation,
  onUpdateMemberRole,
  onRemoveMember,
}) {
  const [subTab, setSubTab] = useState("overview");
  const [onboardingWorkspaceName, setOnboardingWorkspaceName] = useState("");
  const [onboardingIndustry, setOnboardingIndustry] = useState("");
  const [newChannelName, setNewChannelName] = useState("");
  const [channelInput, setChannelInput] = useState("");
  const [sendingChannelMessage, setSendingChannelMessage] = useState(false);

  const formattedChannels = workspaceConversations
    .map(formatWorkspaceChannel)
    .filter(Boolean);

  const selectedChannel =
    formattedChannels.find(
      (ch) => Number(ch.conversation_id) === Number(activeWorkspaceChannelId)
    ) ||
    formattedChannels[0] ||
    null;

  const activeChannelMessages = selectedChannel
    ? messagesByChat[selectedChannel.conversation_id] || []
    : [];

  const activeTypingUsers = selectedChannel
    ? Object.values(typingByChat[selectedChannel.conversation_id] || {})
    : [];

  const activeChannelViewers = selectedChannel
    ? (workspaceViewersByChat[selectedChannel.conversation_id] || []).filter(
        (v) => Number(v.user_id) !== Number(user?.id)
      )
    : [];

  const handleOnboardingSubmit = async (e) => {
    e.preventDefault();
    const trimmed = onboardingWorkspaceName.trim();
    if (trimmed.length < 2) return;
    const ok = await onEnableBusinessAccount({
      workspace_name: trimmed,
      industry: onboardingIndustry || null,
    });
    if (ok) {
      setOnboardingWorkspaceName("");
      setOnboardingIndustry("");
    }
  };

  const handleCreateChannelSubmit = async (e) => {
    e.preventDefault();
    if (!activeWorkspace || !newChannelName.trim()) return;
    const ok = await onCreateWorkspaceChannel(
      activeWorkspace.id,
      newChannelName.trim()
    );
    if (ok) {
      setNewChannelName("");
    }
  };

  const handleChannelSend = async (e) => {
    e.preventDefault();
    if (!selectedChannel || !channelInput.trim() || sendingChannelMessage) return;
    const text = channelInput.trim();
    setChannelInput("");
    setSendingChannelMessage(true);
    try {
      await onSendWorkspaceMessage(selectedChannel.conversation_id, text);
    } finally {
      setSendingChannelMessage(false);
    }
  };

  if (workspaceLoading) {
    return (
      <main className="vn-workspace-view" aria-label="Business Workspace">
        <div className="vn-view-container">
          <div className="vn-card vn-settings-section">
            <p className="vn-view-subtitle">Loading your business workspaces...</p>
          </div>
        </div>
      </main>
    );
  }

  // No business workspaces yet -> Show authentic onboarding & Business Account creation
  if (!activeWorkspace) {
    const isBusinessAccount = user?.account_type === "business";

    return (
      <main className="vn-workspace-view" aria-label="Business Workspace Onboarding">
        <div className="vn-view-container">
          <header className="vn-view-header">
            <div>
              <p className="vn-eyebrow">VAYNORA FOR BUSINESS</p>
              <h1>Business Workspace</h1>
              <p className="vn-view-subtitle">
                Create dedicated workspaces with role-based access control, isolated
                from your personal conversations.
              </p>
            </div>
            <div className="vn-view-header-actions">
              <Button variant="secondary" size="sm" onClick={onReturnToPersonal}>
                Personal Chats
              </Button>
            </div>
          </header>

          <IncomingInvitationsSection
            invitations={incomingInvitations}
            loading={workspaceActionLoading}
            onAccept={onAcceptIncomingInvitation}
            onReject={onRejectIncomingInvitation}
          />

          <section className="vn-card vn-ws-onboarding-card">
            <div className="vn-ws-onboarding-intro">
              <div className="vn-ws-icon-badge">
                <BriefcaseBusiness size={22} />
              </div>
              <div>
                <span className="vn-ws-pill">
                  {isBusinessAccount ? "BUSINESS ACCOUNT ACTIVE" : "PERSONAL ACCOUNT"}
                </span>
                <h2>
                  {isBusinessAccount
                    ? "Create your first Business Workspace"
                    : "Activate your Business Account & Workspace"}
                </h2>
                <p>
                  Business workspaces keep company channels, roles, and settings
                  strictly separate from your personal chats. You can own and switch
                  between multiple workspaces anytime.
                </p>
              </div>
            </div>

            <form onSubmit={handleOnboardingSubmit} className="vn-ws-onboarding-form">
              <div className="vn-ws-form-row">
                <div className="vn-auth-field">
                  <label htmlFor="onboard-ws-name">Workspace or Company Name</label>
                  <input
                    id="onboard-ws-name"
                    type="text"
                    placeholder="e.g., VAYNORA Labs"
                    value={onboardingWorkspaceName}
                    onChange={(e) => setOnboardingWorkspaceName(e.target.value)}
                    minLength={2}
                    maxLength={120}
                    required
                    className="vn-auth-input"
                  />
                </div>

                <div className="vn-auth-field">
                  <label htmlFor="onboard-ws-industry">Industry</label>
                  <select
                    id="onboard-ws-industry"
                    value={onboardingIndustry}
                    onChange={(e) => setOnboardingIndustry(e.target.value)}
                    className="vn-auth-input"
                  >
                    <option value="">Select industry (optional)</option>
                    {INDUSTRY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="vn-ws-onboarding-actions">
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    workspaceActionLoading ||
                    onboardingWorkspaceName.trim().length < 2
                  }
                >
                  <Plus size={16} />
                  <span>
                    {workspaceActionLoading
                      ? "Creating..."
                      : isBusinessAccount
                      ? "Create Business Workspace"
                      : "Enable Business Account & Create Workspace"}
                  </span>
                </Button>

                {!isBusinessAccount && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={workspaceActionLoading}
                    onClick={() => onEnableBusinessAccount({})}
                  >
                    Enable Business Account Only
                  </Button>
                )}
              </div>
            </form>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="vn-workspace-view" aria-label="Business Workspace">
      <div className="vn-view-container vn-ws-container">
        <header className="vn-view-header">
          <div>
            <div className="vn-ws-title-badges">
              <p className="vn-eyebrow">BUSINESS WORKSPACE</p>
              <span className="vn-ws-role-badge">
                <ShieldCheck size={12} />
                <span>{formatWorkspaceRoleLabel(activeWorkspace.role)}</span>
              </span>
              <span className="vn-ws-slug-badge">/{activeWorkspace.slug}</span>
            </div>
            <h1>{activeWorkspace.name}</h1>
            <p className="vn-view-subtitle">
              {activeWorkspace.description ||
                "Dedicated business operations workspace isolated from personal chats."}
            </p>
          </div>

          <div className="vn-ws-header-controls">
            <div className="vn-ws-switcher-wrap">
              <label htmlFor="ws-header-switcher" className="vn-sr-only">
                Switch active workspace
              </label>
              <ArrowLeftRight size={14} className="vn-ws-switcher-icon" />
              <select
                id="ws-header-switcher"
                value={activeWorkspace.id}
                onChange={(e) => onSwitchWorkspace(Number(e.target.value))}
                className="vn-ws-select"
                aria-label="Switch business workspace"
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({formatWorkspaceRoleLabel(ws.role)})
                  </option>
                ))}
              </select>
            </div>

            <Button size="sm" onClick={onOpenCreateWorkspace}>
              <Plus size={15} />
              <span>New Workspace</span>
            </Button>
          </div>
        </header>

        <IncomingInvitationsSection
          invitations={incomingInvitations}
          loading={workspaceActionLoading}
          onAccept={onAcceptIncomingInvitation}
          onReject={onRejectIncomingInvitation}
        />

        <nav className="vn-ws-tabs" aria-label="Business workspace sections">
          {SUB_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`vn-ws-tab ${subTab === tab.id ? "active" : ""}`}
              onClick={() => setSubTab(tab.id)}
            >
              {tab.label}
              {tab.id === "channels" && (
                <span className="vn-ws-tab-count">
                  {formattedChannels.length}
                </span>
              )}
              {tab.id === "members" && (
                <span className="vn-ws-tab-count">
                  {activeWorkspace.member_count}
                </span>
              )}
            </button>
          ))}
        </nav>

        {subTab === "overview" && (
          <>
            <section className="vn-stat-grid" aria-label="Workspace metrics">
              <div className="vn-card vn-stat-card">
                <span className="vn-stat-label">Your Workspaces</span>
                <strong className="vn-stat-value">{workspaces.length}</strong>
              </div>
              <div className="vn-card vn-stat-card">
                <span className="vn-stat-label">Workspace Members</span>
                <strong className="vn-stat-value">
                  {activeWorkspace.member_count}
                </strong>
              </div>
              <div className="vn-card vn-stat-card">
                <span className="vn-stat-label">Business Channels</span>
                <strong className="vn-stat-value">
                  {formattedChannels.length}
                </strong>
              </div>
              <div className="vn-card vn-stat-card">
                <span className="vn-stat-label">Your Workspace Role</span>
                <strong className="vn-stat-value vn-stat-value--sm">
                  {formatWorkspaceRoleLabel(activeWorkspace.role)}
                </strong>
              </div>
            </section>

            <div className="vn-ws-overview-grid">
              <section className="vn-card vn-settings-section">
                <div className="vn-settings-heading">
                  <Building2 size={18} color="var(--brand-soft)" />
                  <div>
                    <h2>Business Identity</h2>
                    <p>Active metadata for {activeWorkspace.name}.</p>
                  </div>
                </div>

                <div className="vn-meta-list">
                  <div className="vn-meta-row">
                    <span>Account Status</span>
                    <strong>
                      {user?.account_type === "business"
                        ? "Business Account"
                        : "Personal Account"}
                    </strong>
                  </div>
                  <div className="vn-meta-row">
                    <span>Industry</span>
                    <strong>{activeWorkspace.industry || "Not specified"}</strong>
                  </div>
                  <div className="vn-meta-row">
                    <span>Business Email</span>
                    <strong>
                      {activeWorkspace.business_email || "Not configured"}
                    </strong>
                  </div>
                  <div className="vn-meta-row">
                    <span>Timezone</span>
                    <strong>{activeWorkspace.timezone || "UTC"}</strong>
                  </div>
                  <div className="vn-meta-row">
                    <span>Default Member Role</span>
                    <strong>
                      {formatWorkspaceRoleLabel(
                        activeWorkspace.settings?.default_member_role
                      )}
                    </strong>
                  </div>
                </div>
              </section>

              <section className="vn-card vn-settings-section">
                <div className="vn-settings-heading">
                  <ShieldCheck size={18} color="var(--accent-cyan)" />
                  <div>
                    <h2>Granted RBAC Capabilities</h2>
                    <p>
                      Server-enforced permissions for{" "}
                      <strong>
                        {formatWorkspaceRoleLabel(activeWorkspace.role)}
                      </strong>
                      .
                    </p>
                  </div>
                </div>

                <div className="vn-ws-perm-chips">
                  {(activeWorkspace.permissions || []).map((perm) => (
                    <span key={perm} className="vn-ws-perm-chip">
                      <CheckCircle2 size={12} />
                      <span>{perm}</span>
                    </span>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}

        {subTab === "channels" && (
          <section className="vn-ws-channels-layout">
            <div className="vn-card vn-ws-channel-sidebar">
              <div className="vn-ws-channel-sidebar-head">
                <div>
                  <h2>Business Channels</h2>
                  <small>Isolated to {activeWorkspace.name}</small>
                </div>
              </div>

              {hasWorkspacePermission(
                activeWorkspace,
                "workspace.conversations.create"
              ) && (
                <form
                  onSubmit={handleCreateChannelSubmit}
                  className="vn-ws-create-channel-form"
                >
                  <input
                    type="text"
                    placeholder="New channel name..."
                    value={newChannelName}
                    onChange={(e) => setNewChannelName(e.target.value)}
                    maxLength={80}
                    className="vn-auth-input"
                    aria-label="New business channel name"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={workspaceActionLoading || !newChannelName.trim()}
                  >
                    <Plus size={15} />
                    <span>Add</span>
                  </Button>
                </form>
              )}

              <div className="vn-ws-channel-list">
                {formattedChannels.length === 0 ? (
                  <p className="vn-modal-status-note">No business channels yet.</p>
                ) : (
                  formattedChannels.map((ch) => {
                    const isSelected =
                      Number(ch.conversation_id) ===
                      Number(selectedChannel?.conversation_id);
                    return (
                      <button
                        key={ch.conversation_id}
                        type="button"
                        className={`vn-conv-item ${isSelected ? "selected" : ""}`}
                        onClick={() =>
                          onSelectWorkspaceChannel(ch.conversation_id)
                        }
                      >
                        <div className="vn-ws-channel-icon" aria-hidden="true">
                          <Hash size={15} />
                        </div>
                        <div className="vn-conv-details">
                          <div className="vn-conv-row">
                            <strong>{ch.name}</strong>
                            {ch.unread_count > 0 && (
                              <span className="vn-unread-badge">
                                {ch.unread_count}
                              </span>
                            )}
                          </div>
                          <p className="vn-conv-sub">
                            {ch.last_message?.content ||
                              `${ch.participants?.length || 1} member(s)`}
                          </p>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="vn-card vn-ws-channel-chat">
              {selectedChannel ? (
                <>
                  <header className="vn-ws-channel-chat-head">
                    <div className="vn-ws-channel-title-wrap">
                      <Hash size={17} color="var(--brand-soft)" />
                      <div>
                        <strong>{selectedChannel.name}</strong>
                        <small>
                          {activeWorkspace.name} · Business Channel (Separate from
                          Personal Chats)
                        </small>
                      </div>
                    </div>
                  </header>

                  <div className="vn-ws-channel-messages">
                    {activeChannelMessages.length === 0 ? (
                      <EmptyState
                        icon={Hash}
                        title={`Welcome to #${selectedChannel.name}`}
                        description="Messages in this channel stay strictly inside this business workspace."
                      />
                    ) : (
                      activeChannelMessages.map((msg) => {
                        const isMine = Number(msg.sender_id) === Number(user?.id);
                        return (
                          <div
                            key={msg.id || msg.client_message_id}
                            className={`vn-message-row ${
                              isMine ? "sent" : "received"
                            }`}
                          >
                            <div className="vn-message-bubble">
                              {!isMine && msg.sender_name && (
                                <span className="vn-message-sender">
                                  {msg.sender_name}
                                </span>
                              )}
                              <p className="vn-message-text">{msg.content}</p>
                              <div className="vn-message-meta">
                                <span>{formatMessageTime(msg.created_at)}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {activeChannelViewers.length > 0 && (
                    <div
                      className="vn-collision-banner"
                      role="status"
                      aria-live="polite"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                        padding: "6px 14px",
                        fontSize: "0.78rem",
                        color: "var(--text-secondary)",
                        background: "rgba(139, 92, 246, 0.08)",
                        borderTop: "1px solid var(--border-subtle)",
                      }}
                    >
                      {activeChannelViewers.map((v) => {
                        const isDrafting = v.mode === "drafting";
                        return (
                          <span
                            key={v.user_id}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                            }}
                          >
                            <span
                              style={{
                                width: "7px",
                                height: "7px",
                                borderRadius: "50%",
                                background: isDrafting
                                  ? "var(--accent-amber, #f59e0b)"
                                  : "var(--accent-cyan, #22d3ee)",
                              }}
                              aria-hidden="true"
                            />
                            <strong>{v.name || v.username || "Agent"}</strong>
                            <span>
                              {isDrafting
                                ? "is drafting a reply…"
                                : "is viewing"}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {activeTypingUsers.length > 0 && (
                    <div className="vn-typing-indicator" aria-live="polite">
                      <span>{formatTypingLabel(activeTypingUsers)}</span>
                    </div>
                  )}

                  <form onSubmit={handleChannelSend} className="vn-composer">
                    <input
                      type="text"
                      placeholder={`Message #${selectedChannel.name} in ${activeWorkspace.name}...`}
                      value={channelInput}
                      onChange={(e) => {
                        setChannelInput(e.target.value);
                        onWorkspaceTyping(
                          selectedChannel.conversation_id,
                          Boolean(e.target.value.trim())
                        );
                      }}
                    />
                    <Button
                      type="submit"
                      className="vn-send-btn"
                      disabled={sendingChannelMessage || !channelInput.trim()}
                      aria-label="Send channel message"
                    >
                      <Send size={16} />
                    </Button>
                  </form>
                </>
              ) : (
                <EmptyState
                  icon={Hash}
                  title="Select a Business Channel"
                  description="Choose or create a channel to collaborate within this business workspace."
                />
              )}
            </div>
          </section>
        )}

        {subTab === "inbox" && (
          <SmartInboxSection
            activeWorkspace={activeWorkspace}
            workspaceMembers={workspaceMembers}
            currentUserId={user?.id}
            workspaceViewersByChat={workspaceViewersByChat}
            onOpenChannel={(convId) => {
              onSelectWorkspaceChannel?.(convId);
              setSubTab("channels");
            }}
          />
        )}

        {subTab === "crm" && (
          <WorkspaceCrmSection
            activeWorkspace={activeWorkspace}
            currentUserId={user?.id}
          />
        )}

        {subTab === "tasks" && (
          <WorkspaceTasksSection
            activeWorkspace={activeWorkspace}
            workspaceMembers={workspaceMembers}
            channels={formattedChannels}
            currentUserId={user?.id}
          />
        )}

        {subTab === "approvals" && (
          <WorkspaceApprovalsSection
            activeWorkspace={activeWorkspace}
            workspaceMembers={workspaceMembers}
            channels={formattedChannels}
            currentUserId={user?.id}
          />
        )}

        {subTab === "templates" && (
          <WorkspaceTemplatesSection
            activeWorkspace={activeWorkspace}
            onInsertTemplate={(text) => {
              setChannelInput((prev) => (prev ? `${prev} ${text}` : text));
              setSubTab("channels");
            }}
          />
        )}

        {subTab === "analytics" && (
          <WorkspaceAnalyticsSection activeWorkspace={activeWorkspace} />
        )}

        {subTab === "members" && (
          <TeamManagementSection
            activeWorkspace={activeWorkspace}
            currentUserId={user?.id}
            workspaceMembers={workspaceMembers}
            workspaceInvitations={workspaceInvitations}
            invitationCounts={invitationCounts}
            workspaceActivities={workspaceActivities}
            roleCatalog={roleCatalog}
            memberSearch={memberSearch}
            memberRoleFilter={memberRoleFilter}
            invitationStatusFilter={invitationStatusFilter}
            workspaceActionLoading={workspaceActionLoading}
            onMemberSearchChange={onMemberSearchChange}
            onMemberRoleFilterChange={onMemberRoleFilterChange}
            onInvitationStatusFilterChange={onInvitationStatusFilterChange}
            onSendInvitation={onSendInvitation}
            onAddMemberDirect={onAddMemberDirect}
            onCancelInvitation={onCancelInvitation}
            onUpdateMemberRole={onUpdateMemberRole}
            onRemoveMember={onRemoveMember}
          />
        )}

        {subTab === "settings" && (
          <WorkspaceSettingsForm
            key={`${activeWorkspace.id}-${activeWorkspace.updated_at || ""}`}
            workspace={activeWorkspace}
            onSaveSettings={onSaveWorkspaceSettings}
            saving={workspaceActionLoading}
          />
        )}
      </div>
    </main>
  );
}

export default BusinessWorkspaceView;
