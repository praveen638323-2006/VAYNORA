import { useCallback, useEffect, useState } from "react";
import { Copy, FileText, Plus, Search, Trash2 } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import { hasWorkspacePermission } from "../../utils/workspaceHelpers";

export default function WorkspaceTemplatesSection({ activeWorkspace, onInsertTemplate }) {
  const workspaceId = activeWorkspace?.id;
  const canManage = hasWorkspacePermission(activeWorkspace, "workspace.templates.manage");

  const [templates, setTemplates] = useState([]);
  const [categories, setCategories] = useState([]);
  const [searchQ, setSearchQ] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Create form
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("General");
  const [shortcut, setShortcut] = useState("");
  const [body, setBody] = useState("");

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  };

  const loadTemplates = useCallback(async () => {
    if (!workspaceId) return;
    setError("");
    try {
      const params = {};
      if (searchQ.trim()) params.q = searchQ.trim();
      if (categoryFilter) params.category = categoryFilter;
      const res = await API.get(`/workspaces/${workspaceId}/templates`, { params });
      setTemplates(res.data?.templates || []);
      setCategories(res.data?.categories || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load response templates.");
    }
  }, [workspaceId, searchQ, categoryFilter]);

  useEffect(() => {
    const id = setTimeout(() => loadTemplates(), 0);
    return () => clearTimeout(id);
  }, [loadTemplates]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    try {
      await API.post(`/workspaces/${workspaceId}/templates`, {
        title: title.trim(),
        category: category.trim() || "General",
        shortcut: shortcut.trim() || null,
        body: body.trim(),
      });
      setTitle("");
      setShortcut("");
      setBody("");
      flash("Template created.");
      loadTemplates();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create template.");
    }
  };

  const handleDelete = async (tid) => {
    try {
      await API.delete(`/workspaces/${workspaceId}/templates/${tid}`);
      flash("Template deleted.");
      loadTemplates();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete template.");
    }
  };

  return (
    <section className="vn-settings-section" style={{ display: "grid", gap: 14 }}>
      {canManage && (
        <form onSubmit={handleCreate} className="vn-card" style={{ display: "grid", gap: 10 }}>
          <div className="vn-settings-heading">
            <FileText size={18} color="var(--brand-soft)" />
            <div>
              <h2>Reusable Response Templates</h2>
              <p>Create shared macros and quick replies organized by category.</p>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
            <input type="text" required placeholder="Template title..." value={title} onChange={(e) => setTitle(e.target.value)} className="vn-auth-input" />
            <input type="text" placeholder="Category (e.g. Billing)" value={category} onChange={(e) => setCategory(e.target.value)} className="vn-auth-input" />
            <input type="text" placeholder="Shortcut (e.g. /refund)" value={shortcut} onChange={(e) => setShortcut(e.target.value)} className="vn-auth-input" />
          </div>
          <textarea rows={3} required placeholder="Template reply text..." value={body} onChange={(e) => setBody(e.target.value)} className="vn-auth-input vn-textarea" />
          <div>
            <Button type="submit" size="sm" disabled={!title.trim() || !body.trim()}>
              <Plus size={14} /> Add Template
            </Button>
          </div>
        </form>
      )}

      {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
      {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 12.5 }}>{toast}</p>}

      <div className="vn-card" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: "1 1 200px" }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input type="text" placeholder="Search templates or shortcuts..." value={searchQ} onChange={(e) => setSearchQ(e.target.value)} className="vn-auth-input" style={{ paddingLeft: 30, width: "100%" }} />
          </div>
          <select className="vn-auth-input" style={{ width: "auto" }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </div>

        {templates.length === 0 ? (
          <EmptyState icon={FileText} title="No response templates yet" description="Managers and admins can create reusable reply templates above." />
        ) : (
          templates.map((tpl) => (
            <div key={tpl.id} style={{ padding: 12, borderRadius: 12, border: "1px solid var(--border-subtle)", background: "var(--bg-surface-alt)", display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <strong>{tpl.title}</strong>
                  <span style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 999, background: "rgba(139,92,246,0.18)", color: "var(--brand-soft)" }}>
                    {tpl.category}
                  </span>
                  {tpl.shortcut && (
                    <code style={{ fontSize: 11, color: "var(--accent-cyan)" }}>{tpl.shortcut}</code>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {onInsertTemplate && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => onInsertTemplate(tpl.body)}>
                      Insert
                    </Button>
                  )}
                  <button
                    type="button"
                    className="vn-icon-btn"
                    title="Copy template"
                    onClick={() => {
                      navigator.clipboard?.writeText(tpl.body);
                      flash("Template copied.");
                    }}
                  >
                    <Copy size={13} />
                  </button>
                  {canManage && (
                    <button type="button" className="vn-icon-btn" title="Delete template" onClick={() => handleDelete(tpl.id)}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>{tpl.body}</p>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
