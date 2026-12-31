import { useCallback, useEffect, useState } from "react";
import { Check, History, Plus, Search, ShieldCheck, X } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import { hasWorkspacePermission } from "../../utils/workspaceHelpers";

const STATUS_BADGE = {
  pending: "#f59e0b",
  approved: "#22c55e",
  rejected: "#ef4444",
};

export default function WorkspaceApprovalsSection({
  activeWorkspace,
  workspaceMembers = [],
  channels = [],
  currentUserId,
}) {
  const workspaceId = activeWorkspace?.id;
  const canDecideAny = hasWorkspacePermission(activeWorkspace, "workspace.approvals.decide");

  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Filters
  const [statusFilter, setStatusFilter] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [mineOnly, setMineOnly] = useState(false);

  // Create form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [approverId, setApproverId] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Decision comment & history expand state
  const [comments, setComments] = useState({});
  const [expandedHistory, setExpandedHistory] = useState({});

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  };

  const loadApprovals = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError("");
    try {
      const params = {};
      if (statusFilter) params.status = statusFilter;
      if (searchQ.trim()) params.q = searchQ.trim();
      if (mineOnly) params.mine = "1";
      const res = await API.get(`/workspaces/${workspaceId}/approvals`, { params });
      setApprovals(res.data?.approvals || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load approval requests.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, statusFilter, searchQ, mineOnly]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadApprovals();
    }, 0);
    return () => clearTimeout(id);
  }, [loadApprovals]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await API.post(`/workspaces/${workspaceId}/approvals`, {
        title: title.trim(),
        description: description.trim() || null,
        approver_id: approverId ? Number(approverId) : null,
        conversation_id: conversationId ? Number(conversationId) : null,
      });
      setTitle("");
      setDescription("");
      setApproverId("");
      setConversationId("");
      flash("Approval request submitted.");
      loadApprovals();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create approval request.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (approvalId, decision) => {
    try {
      await API.post(`/workspaces/${workspaceId}/approvals/${approvalId}/decision`, {
        decision,
        comment: (comments[approvalId] || "").trim() || null,
      });
      setComments((prev) => ({ ...prev, [approvalId]: "" }));
      flash(`Approval ${decision}.`);
      loadApprovals();
    } catch (err) {
      setError(err?.response?.data?.message || `Failed to mark approval ${decision}.`);
    }
  };

  return (
    <section className="vn-settings-section" style={{ display: "grid", gap: 14 }}>
      <form onSubmit={handleCreate} className="vn-card" style={{ display: "grid", gap: 10 }}>
        <div className="vn-settings-heading">
          <ShieldCheck size={18} color="var(--brand-soft)" />
          <div>
            <h2>Approval Workflow</h2>
            <p>Submit requests for sign-off, assign approvers, and track decision history.</p>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
          <input
            type="text"
            maxLength={200}
            required
            placeholder="Request title..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="vn-auth-input"
          />
          <select className="vn-auth-input" value={approverId} onChange={(e) => setApproverId(e.target.value)}>
            <option value="">Any manager/admin approver</option>
            {workspaceMembers.map((m) => (
              <option key={m.user_id} value={m.user_id}>{m.full_name || m.email} ({m.role})</option>
            ))}
          </select>
          <select className="vn-auth-input" value={conversationId} onChange={(e) => setConversationId(e.target.value)}>
            <option value="">Link channel (optional)</option>
            {channels.map((ch) => (
              <option key={ch.conversation_id} value={ch.conversation_id}>#{ch.name}</option>
            ))}
          </select>
        </div>

        <textarea
          rows={2}
          maxLength={4000}
          placeholder="Context or justification for this approval request..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="vn-auth-input vn-textarea"
        />

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
            {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 12.5 }}>{toast}</p>}
          </div>
          <Button type="submit" size="sm" disabled={submitting || !title.trim()}>
            <Plus size={14} /> {submitting ? "Submitting…" : "Request Approval"}
          </Button>
        </div>
      </form>

      <div className="vn-card" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ position: "relative", flex: "1 1 200px" }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input
              type="text"
              placeholder="Search approvals..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              className="vn-auth-input"
              style={{ paddingLeft: 30, width: "100%" }}
            />
          </div>
          <select className="vn-auth-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
          <label className="vn-auth-checkbox" style={{ fontSize: 12.5 }}>
            <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
            <span>Mine / Assigned to me</span>
          </label>
        </div>

        {loading ? (
          <p className="vn-modal-status-note">Loading approvals…</p>
        ) : approvals.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No approval requests" description="Submit a request above to start an approval workflow." />
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {approvals.map((app) => {
              const isAssignedApprover = Number(app.approver_id) === Number(currentUserId);
              const canDecide = app.status === "pending" && (isAssignedApprover || canDecideAny);
              const showHist = Boolean(expandedHistory[app.id]);
              return (
                <div
                  key={app.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-surface-alt)",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong>{app.title}</strong>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          textTransform: "uppercase",
                          padding: "2px 6px",
                          borderRadius: 999,
                          border: `1px solid ${STATUS_BADGE[app.status] || "#94a3b8"}`,
                          color: STATUS_BADGE[app.status] || "#94a3b8",
                        }}
                      >
                        {app.status}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setExpandedHistory((prev) => ({ ...prev, [app.id]: !prev[app.id] }))}
                    >
                      <History size={13} /> History ({app.history?.length || 0})
                    </Button>
                  </div>

                  {app.description && (
                    <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>{app.description}</p>
                  )}
                  <small style={{ color: "var(--text-muted)", fontSize: 11.5 }}>
                    Requested by: {app.requested_by_name || "Unknown"}
                    {" · "}Approver: {app.approver_name || "Any Manager/Admin"}
                    {app.decided_by_name ? ` · Decided by ${app.decided_by_name}` : ""}
                  </small>

                  {app.decision_comment && (
                    <div style={{ fontSize: 12, padding: "6px 8px", borderRadius: 8, background: "rgba(15, 23, 42, 0.55)" }}>
                      <strong>Decision comment:</strong> {app.decision_comment}
                    </div>
                  )}

                  {canDecide && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        type="text"
                        placeholder="Optional comment..."
                        value={comments[app.id] || ""}
                        onChange={(e) => setComments((prev) => ({ ...prev, [app.id]: e.target.value }))}
                        className="vn-auth-input"
                        style={{ flex: "1 1 200px" }}
                      />
                      <Button type="button" size="sm" onClick={() => handleDecision(app.id, "approved")}>
                        <Check size={14} /> Approve
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => handleDecision(app.id, "rejected")}>
                        <X size={14} /> Reject
                      </Button>
                    </div>
                  )}

                  {showHist && app.history?.length > 0 && (
                    <div style={{ display: "grid", gap: 4, borderTop: "1px solid var(--border-subtle)", paddingTop: 8 }}>
                      {app.history.map((h) => (
                        <small key={h.id} style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>
                          <strong>{h.actor_name}</strong> · {h.action}
                          {h.comment ? ` — "${h.comment}"` : ""} · {new Date(h.created_at).toLocaleString()}
                        </small>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
