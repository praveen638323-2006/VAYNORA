import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Crown,
  Flag,
  LogOut,
  Mail,
  Search,
  Settings,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";

export default function GroupManagementModal({
  open,
  groupId,
  onClose,
  onGroupUpdated,
  onLeftOrDeleted,
}) {
  const [tab, setTab] = useState("members"); // members | admins | invitations | settings | actions
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [group, setGroup] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);

  const [memberSearch, setMemberSearch] = useState("");
  const [addMode, setAddMode] = useState(false);
  const [contacts, setContacts] = useState([]);
  const [contactSearch, setContactSearch] = useState("");
  const [selectedContactIds, setSelectedContactIds] = useState([]);

  const [settingsForm, setSettingsForm] = useState({
    name: "",
    description: "",
    avatar_url: "",
    send_messages_policy: "all",
    edit_info_policy: "admins",
    invite_policy: "admins",
  });
  const [saving, setSaving] = useState(false);
  const [reportReason, setReportReason] = useState("");

  const [confirmState, setConfirmState] = useState(null); // { title, description, confirmLabel, onConfirm }

  const loadDetails = useCallback(async () => {
    if (!groupId) return;
    setLoading(true);
    setError("");
    try {
      const res = await API.get(`/groups/${groupId}/manage`);
      const data = res.data;
      setGroup(data.group);
      setPermissions(data.permissions || {});
      setMembers(data.members || []);
      setInvitations(data.invitations || []);
      setAuditLogs(data.audit_logs || []);
      setSettingsForm({
        name: data.group?.name || "",
        description: data.group?.description || "",
        avatar_url: data.group?.avatar_url || "",
        send_messages_policy: data.group?.send_messages_policy || "all",
        edit_info_policy: data.group?.edit_info_policy || "admins",
        invite_policy: data.group?.invite_policy || "admins",
      });
    } catch (err) {
      if (err?.response?.status === 401) {
        setError("Your session has expired. Please sign in again to manage this group.");
      } else {
        setError(err?.response?.data?.message || "Failed to load group details.");
      }
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    if (!open || !groupId) return undefined;
    const timer = setTimeout(() => {
      setNotice("");
      setError("");
      setAddMode(false);
      setSelectedContactIds([]);
      loadDetails();
    }, 0);
    return () => clearTimeout(timer);
  }, [open, groupId, loadDetails]);

  useEffect(() => {
    if (!open || !addMode) return;
    let cancelled = false;
    API.get("/conversations/contacts", { params: contactSearch.trim() ? { q: contactSearch.trim() } : {} })
      .then((res) => {
        if (!cancelled) setContacts(res.data?.contacts || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, addMode, contactSearch]);

  if (!open) return null;

  const memberIdsSet = new Set(members.map((m) => m.id));
  const filteredMembers = members.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (m.full_name || "").toLowerCase().includes(q) ||
      (m.email || "").toLowerCase().includes(q) ||
      (m.effective_role || "").toLowerCase().includes(q)
    );
  });
  const adminsList = members.filter((m) => m.effective_role === "owner" || m.effective_role === "admin");
  const eligibleContacts = contacts.filter((c) => !memberIdsSet.has(c.id));

  const toggleContact = (id) => {
    setSelectedContactIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAddMembers = async () => {
    if (!selectedContactIds.length || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await API.post(`/groups/${groupId}/members`, { member_ids: selectedContactIds });
      setNotice(res.data?.message || "Members added.");
      setSelectedContactIds([]);
      setAddMode(false);
      await loadDetails();
      onGroupUpdated?.();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to add members.");
    } finally {
      setSaving(false);
    }
  };

  const handleInviteContact = async (contactId) => {
    setError("");
    setNotice("");
    try {
      const res = await API.post(`/groups/${groupId}/invitations`, { user_id: contactId });
      setNotice(res.data?.message || "Invitation sent.");
      await loadDetails();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to send invitation.");
    }
  };

  const handleRevokeInvitation = async (invId) => {
    setError("");
    setNotice("");
    try {
      await API.delete(`/groups/${groupId}/invitations/${invId}`);
      setNotice("Invitation revoked.");
      await loadDetails();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to revoke invitation.");
    }
  };

  const handleRemoveMember = (member) => {
    setConfirmState({
      title: `Remove ${member.full_name}?`,
      description: `${member.full_name} will be removed from this group and will no longer receive future messages.`,
      confirmLabel: "Remove Member",
      onConfirm: async () => {
        setConfirmState(null);
        setError("");
        try {
          const res = await API.delete(`/groups/${groupId}/members/${member.id}`);
          setNotice(res.data?.message || "Member removed.");
          await loadDetails();
          onGroupUpdated?.();
        } catch (err) {
          setError(err?.response?.data?.message || "Failed to remove member.");
        }
      },
    });
  };

  const handleRoleChange = async (member, newRole) => {
    setError("");
    setNotice("");
    try {
      const res = await API.patch(`/groups/${groupId}/members/${member.id}/role`, { role: newRole });
      setNotice(res.data?.message || "Role updated.");
      await loadDetails();
      onGroupUpdated?.();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update role.");
    }
  };

  const handleTransferOwnership = (member) => {
    setConfirmState({
      title: `Transfer ownership to ${member.full_name}?`,
      description: `${member.full_name} will become the new Group Owner with full control. You will remain an Admin.`,
      confirmLabel: "Transfer Ownership",
      onConfirm: async () => {
        setConfirmState(null);
        setError("");
        try {
          const res = await API.post(`/groups/${groupId}/transfer-ownership`, { new_owner_id: member.id });
          setNotice(res.data?.message || "Ownership transferred.");
          await loadDetails();
          onGroupUpdated?.();
        } catch (err) {
          setError(err?.response?.data?.message || "Failed to transfer ownership.");
        }
      },
    });
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        name: settingsForm.name,
        description: settingsForm.description,
        avatar_url: settingsForm.avatar_url,
      };
      if (permissions.is_admin) {
        payload.send_messages_policy = settingsForm.send_messages_policy;
        payload.edit_info_policy = settingsForm.edit_info_policy;
        payload.invite_policy = settingsForm.invite_policy;
      }
      const res = await API.patch(`/groups/${groupId}/settings`, payload);
      setNotice(res.data?.message || "Group settings saved.");
      await loadDetails();
      onGroupUpdated?.();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleLeaveGroup = () => {
    setConfirmState({
      title: "Leave Group?",
      description: "You will no longer receive messages from this group.",
      confirmLabel: "Leave Group",
      onConfirm: async () => {
        setConfirmState(null);
        setError("");
        try {
          await API.post(`/groups/${groupId}/leave`);
          onLeftOrDeleted?.(groupId);
          onClose?.();
        } catch (err) {
          setError(err?.response?.data?.message || "Failed to leave group.");
        }
      },
    });
  };

  const handleDeleteGroup = () => {
    setConfirmState({
      title: "Delete Group Permanently?",
      description: "This will delete the group and all its messages for every member. This cannot be undone.",
      confirmLabel: "Delete Group",
      onConfirm: async () => {
        setConfirmState(null);
        setError("");
        try {
          await API.delete(`/groups/${groupId}`);
          onLeftOrDeleted?.(groupId);
          onClose?.();
        } catch (err) {
          setError(err?.response?.data?.message || "Failed to delete group.");
        }
      },
    });
  };

  const handleReportGroup = async (e) => {
    e.preventDefault();
    if (!reportReason.trim()) {
      setError("Please enter a reason to report this group.");
      return;
    }
    setError("");
    setNotice("");
    try {
      const res = await API.post(`/groups/${groupId}/report`, { reason: reportReason.trim() });
      setNotice(res.data?.message || "Report submitted.");
      setReportReason("");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to submit report.");
    }
  };

  const roleBadge = (eff) => {
    if (eff === "owner") {
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, padding: "2px 7px", borderRadius: 99, background: "rgba(245, 158, 11, 0.2)", color: "#fbbf24" }}>
          <Crown size={11} /> Owner
        </span>
      );
    }
    if (eff === "admin") {
      return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, padding: "2px 7px", borderRadius: 99, background: "rgba(139, 92, 246, 0.22)", color: "#c4b5fd" }}>
          <Shield size={11} /> Admin
        </span>
      );
    }
    return <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Member</span>;
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Manage Group"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "rgba(5, 8, 18, 0.72)",
        backdropFilter: "blur(6px)",
        overflowY: "auto",
      }}
    >
      <div
        className="vn-card"
        style={{
          position: "relative",
          zIndex: 10000,
          width: "min(740px, 100%)",
          maxHeight: "calc(100dvh - 32px)",
          display: "flex",
          flexDirection: "column",
          padding: 20,
          gap: 12,
          borderRadius: 16,
          background: "var(--bg-surface, #131827)",
          border: "1px solid var(--border-strong, rgba(255,255,255,0.14))",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.65)",
          boxSizing: "border-box",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexShrink: 0, minWidth: 0 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <p className="vn-eyebrow" style={{ margin: 0 }}>GROUP MANAGEMENT</p>
            <h2 style={{ margin: 0, fontSize: 18, overflowWrap: "anywhere" }}>{group?.name || "Manage Group"}</h2>
          </div>
          <button type="button" className="vn-icon-btn" onClick={onClose} aria-label="Close group management" style={{ flexShrink: 0 }}>
            <X size={18} />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Group management sections"
          style={{
            display: "flex",
            gap: 6,
            flexWrap: "wrap",
            alignItems: "center",
            width: "100%",
            minWidth: 0,
            flexShrink: 0,
            overflowX: "auto",
            paddingBottom: 2,
          }}
        >
          {[
            { id: "members", label: `Members (${members.length})`, icon: Users },
            { id: "admins", label: `Admins (${adminsList.length})`, icon: Shield },
            ...(permissions.is_admin ? [{ id: "invitations", label: `Invitations (${invitations.length})`, icon: Mail }] : []),
            { id: "settings", label: "Info & Permissions", icon: Settings },
            { id: "actions", label: permissions.is_admin ? "Audit & Actions" : "Group Actions", icon: Flag },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`vn-btn vn-btn-sm ${tab === item.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                style={{ flexShrink: 0, whiteSpace: "nowrap" }}
                onClick={() => setTab(item.id)}
              >
                <Icon size={13} /> {item.label}
              </button>
            );
          })}
        </div>

        {error && (
          <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{error}</span>
            <button type="button" className="vn-text-action" onClick={loadDetails} style={{ flexShrink: 0 }}>
              Retry
            </button>
          </div>
        )}
        {notice && <div role="status" className="vn-auth-alert vn-auth-alert--success" style={{ margin: 0, flexShrink: 0 }}>{notice}</div>}

        <div style={{ flex: "1 1 auto", minHeight: 0, minWidth: 0, overflowY: "auto", overflowX: "hidden", display: "grid", gap: 10, paddingRight: 4 }}>
          {loading && !group ? (
            <p className="vn-modal-status-note">Loading group details…</p>
          ) : tab === "members" ? (
            <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <div style={{ position: "relative", flex: 1, minWidth: 160 }}>
                  <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                  <input
                    type="text"
                    className="vn-auth-input"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Search group members..."
                    style={{ paddingLeft: 32, fontSize: 12.5 }}
                  />
                </div>
                {permissions.can_invite && (
                  <Button type="button" size="sm" onClick={() => setAddMode((v) => !v)}>
                    <UserPlus size={14} /> {addMode ? "Close Picker" : "Add Members"}
                  </Button>
                )}
              </div>

              {addMode && permissions.can_invite && (
                <div style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", display: "grid", gap: 8 }}>
                  <input
                    type="text"
                    className="vn-auth-input"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Search VAYNORA contacts to add..."
                    style={{ fontSize: 12.5 }}
                  />
                  <div style={{ maxHeight: 160, overflowY: "auto", display: "grid", gap: 4 }}>
                    {eligibleContacts.length === 0 ? (
                      <small style={{ color: "var(--text-muted)" }}>No eligible contacts available to add.</small>
                    ) : (
                      eligibleContacts.map((c) => {
                        const checked = selectedContactIds.includes(c.id);
                        return (
                          <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 6px", borderRadius: 8, background: checked ? "rgba(139,92,246,0.16)" : "transparent" }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleContact(c.id)}
                              aria-label={`Select ${c.full_name}`}
                            />
                            <Avatar name={c.full_name} src={c.profile_picture} size={28} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <strong style={{ fontSize: 12.5, display: "block" }}>{c.full_name}</strong>
                              <small style={{ color: "var(--text-muted)", fontSize: 11 }}>{c.email}</small>
                            </div>
                            <Button type="button" size="sm" variant="secondary" onClick={() => handleInviteContact(c.id)}>
                              Invite
                            </Button>
                          </div>
                        );
                      })
                    )}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <small style={{ color: "var(--text-muted)" }}>{selectedContactIds.length} selected</small>
                    <Button type="button" size="sm" disabled={!selectedContactIds.length || saving} onClick={handleAddMembers}>
                      {saving ? "Adding..." : `Add Selected (${selectedContactIds.length})`}
                    </Button>
                  </div>
                </div>
              )}

              <div style={{ display: "grid", gap: 6 }}>
                {filteredMembers.map((m) => (
                  <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: 8, borderRadius: 10, border: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", minWidth: 0, flexWrap: "wrap" }}>
                    <Avatar name={m.full_name} src={m.profile_picture} size={34} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 13, overflowWrap: "anywhere" }}>{m.full_name}</strong>
                        {roleBadge(m.effective_role)}
                      </div>
                      <small style={{ color: "var(--text-muted)", fontSize: 11, display: "block", overflowWrap: "anywhere" }}>{m.email}</small>
                    </div>
                    {permissions.is_admin && !m.is_owner && (
                      <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                        {m.effective_role === "member" ? (
                          <button
                            type="button"
                            className="vn-icon-btn"
                            title="Promote to Admin"
                            aria-label={`Promote ${m.full_name} to Admin`}
                            onClick={() => handleRoleChange(m, "admin")}
                          >
                            <Shield size={15} />
                          </button>
                        ) : permissions.is_owner ? (
                          <button
                            type="button"
                            className="vn-icon-btn"
                            title="Demote to Member"
                            aria-label={`Demote ${m.full_name} to Member`}
                            onClick={() => handleRoleChange(m, "member")}
                          >
                            <ShieldOff size={15} />
                          </button>
                        ) : null}
                        {(permissions.is_owner || m.effective_role === "member") && (
                          <button
                            type="button"
                            className="vn-icon-btn"
                            title="Remove Member"
                            aria-label={`Remove ${m.full_name}`}
                            onClick={() => handleRemoveMember(m)}
                          >
                            <UserMinus size={15} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : tab === "admins" ? (
            <div style={{ display: "grid", gap: 6 }}>
              {adminsList.map((m) => (
                <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: 8, borderRadius: 10, border: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", minWidth: 0, flexWrap: "wrap" }}>
                  <Avatar name={m.full_name} src={m.profile_picture} size={34} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 13, overflowWrap: "anywhere" }}>{m.full_name}</strong>
                      {roleBadge(m.effective_role)}
                    </div>
                    <small style={{ color: "var(--text-muted)", fontSize: 11, display: "block", overflowWrap: "anywhere" }}>{m.email}</small>
                  </div>
                  {permissions.is_owner && !m.is_owner && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flexShrink: 0 }}>
                      <Button type="button" size="sm" variant="secondary" onClick={() => handleTransferOwnership(m)}>
                        <Crown size={13} /> Make Owner
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => handleRoleChange(m, "member")}>
                        Demote
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : tab === "invitations" ? (
            <div style={{ display: "grid", gap: 6 }}>
              {invitations.length === 0 ? (
                <p className="vn-modal-status-note">No pending invitations.</p>
              ) : (
                invitations.map((inv) => (
                  <div key={inv.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: 8, borderRadius: 10, border: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)" }}>
                    <Avatar name={inv.invited_user?.full_name || "User"} src={inv.invited_user?.profile_picture} size={32} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong style={{ fontSize: 12.5, display: "block" }}>{inv.invited_user?.full_name}</strong>
                      <small style={{ color: "var(--text-muted)", fontSize: 11 }}>
                        Invited by {inv.invited_by_name || "Admin"} · Pending
                      </small>
                    </div>
                    <Button type="button" size="sm" variant="secondary" onClick={() => handleRevokeInvitation(inv.id)}>
                      Revoke
                    </Button>
                  </div>
                ))
              )}
            </div>
          ) : tab === "settings" ? (
            <form onSubmit={handleSaveSettings} style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Group Name
                <input
                  type="text"
                  className="vn-auth-input"
                  value={settingsForm.name}
                  disabled={!permissions.can_edit_info}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, name: e.target.value }))}
                  maxLength={80}
                />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Description
                <textarea
                  className="vn-auth-input"
                  rows={2}
                  value={settingsForm.description}
                  disabled={!permissions.can_edit_info}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, description: e.target.value }))}
                  maxLength={500}
                />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Group Image URL (optional)
                <input
                  type="text"
                  className="vn-auth-input"
                  value={settingsForm.avatar_url}
                  disabled={!permissions.can_edit_info}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, avatar_url: e.target.value }))}
                  placeholder="https://..."
                />
              </label>

              {permissions.is_admin && (
                <>
                  <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                    Who can send messages
                    <select
                      className="vn-auth-input"
                      value={settingsForm.send_messages_policy}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, send_messages_policy: e.target.value }))}
                    >
                      <option value="all">All members</option>
                      <option value="admins">Only owners & admins</option>
                    </select>
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                    Who can edit group info
                    <select
                      className="vn-auth-input"
                      value={settingsForm.edit_info_policy}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, edit_info_policy: e.target.value }))}
                    >
                      <option value="admins">Only owners & admins</option>
                      <option value="all">All members</option>
                    </select>
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                    Who can add / invite members
                    <select
                      className="vn-auth-input"
                      value={settingsForm.invite_policy}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, invite_policy: e.target.value }))}
                    >
                      <option value="admins">Only owners & admins</option>
                      <option value="all">All members</option>
                    </select>
                  </label>
                </>
              )}

              {(permissions.can_edit_info || permissions.is_admin) && (
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <Button type="submit" size="sm" disabled={saving}>
                    {saving ? "Saving..." : "Save Changes"}
                  </Button>
                </div>
              )}
            </form>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              <form onSubmit={handleReportGroup} style={{ display: "grid", gap: 6, padding: 10, borderRadius: 10, border: "1px solid var(--border-subtle)" }}>
                <strong style={{ fontSize: 13 }}>Report Group</strong>
                <input
                  type="text"
                  className="vn-auth-input"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Describe the issue..."
                  maxLength={255}
                />
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <Button type="submit" size="sm" variant="secondary">
                    <Flag size={13} /> Submit Report
                  </Button>
                </div>
              </form>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {!permissions.is_owner && (
                  <Button type="button" size="sm" variant="secondary" onClick={handleLeaveGroup}>
                    <LogOut size={14} /> Leave Group
                  </Button>
                )}
                {permissions.is_owner && (
                  <Button type="button" size="sm" variant="danger" onClick={handleDeleteGroup}>
                    <Trash2 size={14} /> Delete Group
                  </Button>
                )}
              </div>

              {permissions.is_admin && (
                <div style={{ display: "grid", gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>Recent Admin Activity</strong>
                  {auditLogs.length === 0 ? (
                    <small style={{ color: "var(--text-muted)" }}>No administrative actions recorded yet.</small>
                  ) : (
                    auditLogs.map((log) => (
                      <div key={log.id} style={{ padding: 7, borderRadius: 8, background: "var(--bg-surface-alt)", fontSize: 11.5, minWidth: 0, overflowWrap: "anywhere" }}>
                        <strong>{log.actor_name}</strong> · <span>{log.action.replace(/_/g, " ")}</span>
                        {log.details ? <span style={{ color: "var(--text-muted)" }}> — {log.details}</span> : null}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {confirmState && (
        <ConfirmDialog
          open
          title={confirmState.title}
          description={confirmState.description}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>,
    document.body
  );
}
