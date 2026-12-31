import { useCallback, useEffect, useState } from "react";
import { CheckSquare, Plus, Search, Trash2 } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";

const PRIORITY_COLORS = {
  low: "#94a3b8",
  medium: "#38bdf8",
  high: "#f59e0b",
  urgent: "#ef4444",
};

export default function WorkspaceTasksSection({
  activeWorkspace,
  workspaceMembers = [],
  channels = [],
  currentUserId,
}) {
  const workspaceId = activeWorkspace?.id;
  const isManagerPlus = ["owner", "admin", "manager"].includes(activeWorkspace?.role);

  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Filters
  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");

  // Create form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("medium");
  const [dueAt, setDueAt] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  };

  const loadTasks = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError("");
    try {
      const params = { workspace_id: workspaceId };
      if (statusFilter) params.status = statusFilter;
      if (priorityFilter) params.priority = priorityFilter;
      if (assigneeFilter) params.assigned_to_user_id = assigneeFilter;
      if (searchQ.trim()) params.q = searchQ.trim();
      const res = await API.get("/tasks/", { params });
      setTasks(res.data?.tasks || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load workspace tasks.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, statusFilter, priorityFilter, assigneeFilter, searchQ]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadTasks();
    }, 0);
    return () => clearTimeout(id);
  }, [loadTasks]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await API.post("/tasks/", {
        title: title.trim(),
        description: description.trim() || null,
        priority,
        workspace_id: workspaceId,
        conversation_id: conversationId ? Number(conversationId) : null,
        assigned_to_user_id: assigneeId ? Number(assigneeId) : null,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        source_type: "workspace",
      });
      setTitle("");
      setDescription("");
      setDueAt("");
      setConversationId("");
      setAssigneeId("");
      flash("Task created.");
      loadTasks();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create task.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdate = async (taskId, patch) => {
    try {
      await API.patch(`/tasks/${taskId}`, patch);
      flash("Task updated.");
      loadTasks();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update task.");
    }
  };

  const handleDelete = async (taskId) => {
    try {
      await API.delete(`/tasks/${taskId}`);
      flash("Task deleted.");
      loadTasks();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete task.");
    }
  };

  return (
    <section className="vn-settings-section" style={{ display: "grid", gap: 14 }}>
      <form onSubmit={handleCreate} className="vn-card" style={{ display: "grid", gap: 10 }}>
        <div className="vn-settings-heading">
          <CheckSquare size={18} color="var(--brand-soft)" />
          <div>
            <h2>Workspace Task Management</h2>
            <p>Create, assign, and track tasks linked to business conversations.</p>
          </div>
        </div>

        <div className="vn-ws-form-row">
          <input
            type="text"
            maxLength={200}
            required
            placeholder="Task title..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="vn-auth-input"
          />
          <select className="vn-auth-input" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="low">Low Priority</option>
            <option value="medium">Medium Priority</option>
            <option value="high">High Priority</option>
            <option value="urgent">Urgent Priority</option>
          </select>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
          <select className="vn-auth-input" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
            <option value="">Assign to me</option>
            {workspaceMembers.map((m) => (
              <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>
            ))}
          </select>
          <select className="vn-auth-input" value={conversationId} onChange={(e) => setConversationId(e.target.value)}>
            <option value="">Link channel (optional)</option>
            {channels.map((ch) => (
              <option key={ch.conversation_id} value={ch.conversation_id}>#{ch.name}</option>
            ))}
          </select>
          <input
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            className="vn-auth-input"
            aria-label="Due date"
          />
        </div>

        <textarea
          rows={2}
          maxLength={5000}
          placeholder="Optional description..."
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
            <Plus size={14} /> {submitting ? "Creating…" : "Create Task"}
          </Button>
        </div>
      </form>

      <div className="vn-card" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          <div style={{ position: "relative" }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input
              type="text"
              placeholder="Search tasks..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              className="vn-auth-input"
              style={{ paddingLeft: 30, width: "100%" }}
            />
          </div>
          <select className="vn-auth-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="todo">Pending (To Do)</option>
            <option value="in_progress">In Progress</option>
            <option value="done">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <select className="vn-auth-input" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All Priorities</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
          <select className="vn-auth-input" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
            <option value="">All Assignees</option>
            {workspaceMembers.map((m) => (
              <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>
            ))}
          </select>
        </div>

        {loading ? (
          <p className="vn-modal-status-note">Loading tasks…</p>
        ) : tasks.length === 0 ? (
          <EmptyState icon={CheckSquare} title="No workspace tasks" description="Create a task above to track action items for your team." />
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {tasks.map((task) => {
              const canDelete = Number(task.created_by) === Number(currentUserId) || isManagerPlus;
              return (
                <div
                  key={task.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-surface-alt)",
                    display: "grid",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong>{task.title}</strong>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          textTransform: "uppercase",
                          padding: "2px 6px",
                          borderRadius: 999,
                          border: `1px solid ${PRIORITY_COLORS[task.priority] || "#94a3b8"}`,
                          color: PRIORITY_COLORS[task.priority] || "#94a3b8",
                        }}
                      >
                        {task.priority}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <select
                        className="vn-auth-input"
                        style={{ padding: "4px 6px", fontSize: 11.5 }}
                        value={task.status}
                        onChange={(e) => handleUpdate(task.id, { status: e.target.value })}
                      >
                        <option value="todo">Pending</option>
                        <option value="in_progress">In Progress</option>
                        <option value="done">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      {canDelete && (
                        <button type="button" className="vn-icon-btn" aria-label="Delete task" onClick={() => handleDelete(task.id)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  {task.description && (
                    <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>{task.description}</p>
                  )}
                  <small style={{ color: "var(--text-muted)", fontSize: 11.5 }}>
                    Assignee: {task.assigned_to_name || "Unassigned"}
                    {task.due_at ? ` · Due: ${new Date(task.due_at).toLocaleString()}` : ""}
                    {task.conversation_id ? ` · Channel #${task.conversation_id}` : ""}
                  </small>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
