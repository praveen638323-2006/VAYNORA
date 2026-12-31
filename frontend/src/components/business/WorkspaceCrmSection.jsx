import { useCallback, useEffect, useState } from "react";
import { Plus, Search, Tag, Trash2, UserCircle2, Users } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import { hasWorkspacePermission } from "../../utils/workspaceHelpers";

const AVAILABILITY_COLORS = {
  online: "#22c55e",
  away: "#f59e0b",
  busy: "#ef4444",
  offline: "#64748b",
};

export default function WorkspaceCrmSection({ activeWorkspace, currentUserId }) {
  const workspaceId = activeWorkspace?.id;
  const canManageCrm = hasWorkspacePermission(activeWorkspace, "workspace.crm.manage");
  const canManageTags = hasWorkspacePermission(activeWorkspace, "workspace.tags.manage");

  const [customers, setCustomers] = useState([]);
  const [tags, setTags] = useState([]);
  const [agents, setAgents] = useState([]);
  const [myStatus, setMyStatus] = useState("online");
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerConvs, setCustomerConvs] = useState([]);
  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Create customer form
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [notes, setNotes] = useState("");
  const [priority, setPriority] = useState("medium");
  const [status, setStatus] = useState("active");

  // Create tag form
  const [tagName, setTagName] = useState("");
  const [tagColor, setTagColor] = useState("#8b5cf6");

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  };

  const loadAll = useCallback(async () => {
    if (!workspaceId) return;
    setError("");
    try {
      const params = {};
      if (searchQ.trim()) params.q = searchQ.trim();
      if (statusFilter) params.status = statusFilter;
      const [custRes, tagRes, availRes] = await Promise.all([
        API.get(`/workspaces/${workspaceId}/customers`, { params }),
        API.get(`/workspaces/${workspaceId}/tags`),
        API.get(`/workspaces/${workspaceId}/availability`),
      ]);
      setCustomers(custRes.data?.customers || []);
      setTags(tagRes.data?.tags || []);
      const agList = availRes.data?.agents || [];
      setAgents(agList);
      const mine = agList.find((a) => Number(a.user_id) === Number(currentUserId));
      if (mine) setMyStatus(mine.availability_status || "online");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load CRM data.");
    }
  }, [workspaceId, searchQ, statusFilter, currentUserId]);

  useEffect(() => {
    const id = setTimeout(() => loadAll(), 0);
    return () => clearTimeout(id);
  }, [loadAll]);

  const loadCustomerHistory = async (custId) => {
    try {
      const res = await API.get(`/workspaces/${workspaceId}/customers/${custId}`);
      setSelectedCustomer(res.data?.customer || null);
      setCustomerConvs(res.data?.conversations || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load customer history.");
    }
  };

  const handleAvailabilityChange = async (next) => {
    try {
      await API.patch(`/workspaces/${workspaceId}/availability`, { availability_status: next });
      setMyStatus(next);
      flash(`Status updated to ${next}.`);
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update availability.");
    }
  };

  const handleCreateCustomer = async (e) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    try {
      await API.post(`/workspaces/${workspaceId}/customers`, {
        full_name: fullName.trim(),
        email: email.trim() || null,
        phone: phone.trim() || null,
        company: company.trim() || null,
        notes: notes.trim() || null,
        status,
        priority,
      });
      setFullName("");
      setEmail("");
      setPhone("");
      setCompany("");
      setNotes("");
      flash("Customer profile created.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create customer.");
    }
  };

  const handleDeleteCustomer = async (cid) => {
    try {
      await API.delete(`/workspaces/${workspaceId}/customers/${cid}`);
      if (selectedCustomer?.id === cid) {
        setSelectedCustomer(null);
        setCustomerConvs([]);
      }
      flash("Customer removed.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete customer.");
    }
  };

  const handleCreateTag = async (e) => {
    e.preventDefault();
    if (!tagName.trim()) return;
    try {
      await API.post(`/workspaces/${workspaceId}/tags`, { name: tagName.trim(), color: tagColor });
      setTagName("");
      flash("Tag created.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create tag.");
    }
  };

  const handleDeleteTag = async (tid) => {
    try {
      await API.delete(`/workspaces/${workspaceId}/tags/${tid}`);
      flash("Tag deleted.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete tag.");
    }
  };

  return (
    <section className="vn-settings-section" style={{ display: "grid", gap: 14 }}>
      {/* Agent Availability */}
      <div className="vn-card" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 }}>
            <Users size={16} color="var(--accent-cyan)" /> Agent Availability
          </strong>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
            My status:
            <select
              className="vn-auth-input"
              style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}
              value={myStatus}
              onChange={(e) => handleAvailabilityChange(e.target.value)}
            >
              <option value="online">Online</option>
              <option value="away">Away</option>
              <option value="busy">Busy</option>
              <option value="offline">Offline</option>
            </select>
          </label>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {agents.map((a) => (
            <span
              key={a.user_id}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 10px",
                borderRadius: 999,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-surface-alt)",
                fontSize: 12,
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: 999, background: AVAILABILITY_COLORS[a.availability_status] || "#64748b" }} />
              {a.full_name} ({a.availability_status})
            </span>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
      {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 12.5 }}>{toast}</p>}

      {/* Custom Tags Manager */}
      <div className="vn-card" style={{ display: "grid", gap: 10 }}>
        <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 }}>
          <Tag size={15} color="var(--brand-soft)" /> Custom Conversation Tags
        </strong>
        {canManageTags && (
          <form onSubmit={handleCreateTag} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="text"
              maxLength={40}
              placeholder="New tag name (e.g. Billing, VIP)..."
              value={tagName}
              onChange={(e) => setTagName(e.target.value)}
              className="vn-auth-input"
              style={{ flex: "1 1 180px" }}
            />
            <input type="color" value={tagColor} onChange={(e) => setTagColor(e.target.value)} style={{ width: 38, height: 34, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "transparent" }} />
            <Button type="submit" size="sm" disabled={!tagName.trim()}><Plus size={13} /> Add Tag</Button>
          </form>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {tags.length === 0 ? (
            <small style={{ color: "var(--text-muted)" }}>No tags yet.</small>
          ) : (
            tags.map((t) => (
              <span
                key={t.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "4px 10px",
                  borderRadius: 999,
                  border: `1px solid ${t.color}`,
                  fontSize: 12,
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: 999, background: t.color }} />
                {t.name}
                {canManageTags && (
                  <button type="button" onClick={() => handleDeleteTag(t.id)} style={{ border: 0, background: "transparent", color: "var(--text-muted)", cursor: "pointer", padding: 0 }}>
                    <Trash2 size={11} />
                  </button>
                )}
              </span>
            ))
          )}
        </div>
      </div>

      {/* Create Customer Profile */}
      {canManageCrm && (
        <form onSubmit={handleCreateCustomer} className="vn-card" style={{ display: "grid", gap: 10 }}>
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 }}>
            <UserCircle2 size={16} color="var(--brand-soft)" /> Add Customer Profile
          </strong>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
            <input type="text" required placeholder="Full name*" value={fullName} onChange={(e) => setFullName(e.target.value)} className="vn-auth-input" />
            <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="vn-auth-input" />
            <input type="text" placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="vn-auth-input" />
            <input type="text" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} className="vn-auth-input" />
            <select className="vn-auth-input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">Active</option>
              <option value="lead">Lead</option>
              <option value="vip">VIP</option>
              <option value="inactive">Inactive</option>
            </select>
            <select className="vn-auth-input" value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <textarea rows={2} placeholder="Customer CRM notes..." value={notes} onChange={(e) => setNotes(e.target.value)} className="vn-auth-input vn-textarea" />
          <div>
            <Button type="submit" size="sm" disabled={!fullName.trim()}><Plus size={14} /> Create Customer</Button>
          </div>
        </form>
      )}

      {/* Customer Directory + Interaction History */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.3fr) minmax(260px, 1fr)", gap: 14, alignItems: "start" }}>
        <div className="vn-card" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <div style={{ position: "relative", flex: "1 1 180px" }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
              <input type="text" placeholder="Search customers..." value={searchQ} onChange={(e) => setSearchQ(e.target.value)} className="vn-auth-input" style={{ paddingLeft: 30, width: "100%" }} />
            </div>
            <select className="vn-auth-input" style={{ width: "auto" }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="lead">Lead</option>
              <option value="vip">VIP</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          {customers.length === 0 ? (
            <EmptyState icon={UserCircle2} title="No customer profiles yet" description="Create a customer profile above to link conversations and track history." />
          ) : (
            customers.map((c) => (
              <div
                key={c.id}
                onClick={() => loadCustomerHistory(c.id)}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  border: selectedCustomer?.id === c.id ? "1px solid var(--brand)" : "1px solid var(--border-subtle)",
                  background: "var(--bg-surface-alt)",
                  cursor: "pointer",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <div>
                  <strong style={{ fontSize: 13.5 }}>{c.full_name}</strong>
                  <small style={{ display: "block", color: "var(--text-secondary)", fontSize: 11.5 }}>
                    {c.company ? `${c.company} · ` : ""}{c.email || c.phone || "No contact info"} · {c.conversation_count || 0} chat(s)
                  </small>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 10.5, textTransform: "uppercase", color: "var(--accent-cyan)" }}>{c.status}</span>
                  {canManageTags && (
                    <button type="button" className="vn-icon-btn" onClick={(e) => { e.stopPropagation(); handleDeleteCustomer(c.id); }}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <aside className="vn-card" style={{ display: "grid", gap: 8 }}>
          <strong style={{ fontSize: 14 }}>Customer Details &amp; History</strong>
          {!selectedCustomer ? (
            <p className="vn-modal-status-note">Select a customer to inspect profile notes and linked conversations.</p>
          ) : (
            <>
              <div style={{ fontSize: 12.5 }}>
                <strong>{selectedCustomer.full_name}</strong>
                <div>{selectedCustomer.email || "—"} · {selectedCustomer.phone || "—"}</div>
                <div style={{ color: "var(--text-secondary)" }}>{selectedCustomer.company || "No company"}</div>
                {selectedCustomer.notes && (
                  <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", color: "var(--text-secondary)" }}>{selectedCustomer.notes}</p>
                )}
              </div>
              <small style={{ color: "var(--text-muted)", fontWeight: 600 }}>Linked Conversations ({customerConvs.length})</small>
              {customerConvs.length === 0 ? (
                <small style={{ color: "var(--text-muted)" }}>No conversations linked yet.</small>
              ) : (
                customerConvs.map((cv) => (
                  <div key={cv.conversation_id} style={{ padding: 8, borderRadius: 8, background: "var(--bg-surface-alt)", fontSize: 12 }}>
                    <strong>#{cv.name}</strong> · {cv.status} · {cv.priority}
                    {cv.assigned_to_name ? ` · ${cv.assigned_to_name}` : ""}
                  </div>
                ))
              )}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
