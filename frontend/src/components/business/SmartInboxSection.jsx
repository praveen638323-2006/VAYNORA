import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Edit2,
  Inbox,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  UserCheck,
} from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import { formatMessageTime } from "../../utils/chatHelpers";
import { hasWorkspacePermission } from "../../utils/workspaceHelpers";

const PRIORITY_COLORS = {
  low: "#94a3b8",
  medium: "#38bdf8",
  high: "#f59e0b",
  urgent: "#ef4444",
};

export default function SmartInboxSection({
  activeWorkspace,
  workspaceMembers = [],
  currentUserId,
  workspaceViewersByChat = {},
  onOpenChannel,
}) {
  const workspaceId = activeWorkspace?.id;
  const canManageInbox = hasWorkspacePermission(activeWorkspace, "workspace.inbox.manage");
  const canWriteNotes = hasWorkspacePermission(activeWorkspace, "workspace.notes.write");
  const userRole = activeWorkspace?.role || "member";
  const isManagerPlus = ["owner", "admin", "manager"].includes(userRole);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Filters
  const [searchQ, setSearchQ] = useState("");
  const [readState, setReadState] = useState("all");
  const [assignedFilter, setAssignedFilter] = useState("all");
  const [assignedTo, setAssignedTo] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [allTags, setAllTags] = useState([]);
  const [allCustomers, setAllCustomers] = useState([]);

  // Selected conversation & internal notes
  const [selectedConvId, setSelectedConvId] = useState(null);
  const [notes, setNotes] = useState([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [newNote, setNewNote] = useState("");
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [editingContent, setEditingContent] = useState("");

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  };

  const loadInbox = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError("");
    try {
      const params = {
        read_state: readState,
        assigned: assignedFilter,
      };
      if (searchQ.trim()) params.q = searchQ.trim();
      if (assignedTo) params.assigned_to = assignedTo;
      if (statusFilter) params.status = statusFilter;
      if (priorityFilter) params.priority = priorityFilter;
      if (tagFilter) params.tag_id = tagFilter;
      const [res, tagRes, custRes] = await Promise.all([
        API.get(`/workspaces/${workspaceId}/inbox`, { params }),
        API.get(`/workspaces/${workspaceId}/tags`).catch(() => ({ data: { tags: [] } })),
        API.get(`/workspaces/${workspaceId}/customers`).catch(() => ({ data: { customers: [] } })),
      ]);
      setItems(res.data?.conversations || []);
      setAllTags(tagRes.data?.tags || []);
      setAllCustomers(custRes.data?.customers || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load Smart Inbox.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, readState, assignedFilter, searchQ, assignedTo, statusFilter, priorityFilter, tagFilter]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadInbox();
    }, 0);
    return () => clearTimeout(id);
  }, [loadInbox]);

  const loadNotes = useCallback(async (convId) => {
    if (!workspaceId || !convId) {
      setNotes([]);
      return;
    }
    setNotesLoading(true);
    try {
      const res = await API.get(`/workspaces/${workspaceId}/conversations/${convId}/notes`);
      setNotes(res.data?.notes || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load internal notes.");
    } finally {
      setNotesLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadNotes(selectedConvId);
    }, 0);
    return () => clearTimeout(id);
  }, [selectedConvId, loadNotes]);

  const updateState = async (convId, patch) => {
    try {
      await API.patch(`/workspaces/${workspaceId}/conversations/${convId}/state`, patch);
      flash("Inbox updated.");
      loadInbox();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update conversation state.");
    }
  };

  const handleAddNote = async (e) => {
    e.preventDefault();
    if (!selectedConvId || !newNote.trim()) return;
    try {
      await API.post(`/workspaces/${workspaceId}/conversations/${selectedConvId}/notes`, {
        content: newNote.trim(),
      });
      setNewNote("");
      flash("Internal note saved.");
      loadNotes(selectedConvId);
      loadInbox();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to save note.");
    }
  };

  const handleUpdateNote = async (noteId) => {
    if (!editingContent.trim()) return;
    try {
      await API.patch(`/workspaces/${workspaceId}/notes/${noteId}`, {
        content: editingContent.trim(),
      });
      setEditingNoteId(null);
      setEditingContent("");
      flash("Internal note updated.");
      loadNotes(selectedConvId);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update note.");
    }
  };

  const handleDeleteNote = async (noteId) => {
    try {
      await API.delete(`/workspaces/${workspaceId}/notes/${noteId}`);
      flash("Internal note deleted.");
      loadNotes(selectedConvId);
      loadInbox();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete note.");
    }
  };

  const selectedItem = items.find((c) => Number(c.conversation_id) === Number(selectedConvId)) || null;

  return (
    <section className="vn-settings-section" style={{ display: "grid", gap: 14 }}>
      <div className="vn-card" style={{ display: "grid", gap: 12 }}>
        <div className="vn-settings-heading">
          <Inbox size={18} color="var(--brand-soft)" />
          <div>
            <h2>Smart Business Inbox</h2>
            <p>Triage business conversations by status, priority, read state, and assigned teammate.</p>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          <div style={{ position: "relative" }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input
              type="text"
              placeholder="Search inbox..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              className="vn-auth-input"
              style={{ paddingLeft: 30, width: "100%" }}
            />
          </div>
          <select className="vn-auth-input" value={readState} onChange={(e) => setReadState(e.target.value)}>
            <option value="all">All (Read &amp; Unread)</option>
            <option value="unread">Unread Only</option>
            <option value="read">Read Only</option>
          </select>
          <select className="vn-auth-input" value={assignedFilter} onChange={(e) => setAssignedFilter(e.target.value)}>
            <option value="all">All Assignments</option>
            <option value="assigned">Assigned</option>
            <option value="unassigned">Unassigned</option>
          </select>
          <select className="vn-auth-input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">Any Assignee</option>
            {workspaceMembers.map((m) => (
              <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>
            ))}
          </select>
          <select className="vn-auth-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="open">Open</option>
            <option value="pending">Pending</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
          <select className="vn-auth-input" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All Priorities</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
          <select className="vn-auth-input" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)}>
            <option value="">All Tags</option>
            {allTags.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </div>

        {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
        {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 12.5 }}>{toast}</p>}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(280px, 1fr)", gap: 14, alignItems: "start" }}>
        <div className="vn-card" style={{ display: "grid", gap: 8 }}>
          {loading ? (
            <p className="vn-modal-status-note">Loading inbox…</p>
          ) : items.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title="No matching conversations"
              description="Adjust your filters or create a business channel."
            />
          ) : (
            items.map((item) => {
              const isSelected = Number(item.conversation_id) === Number(selectedConvId);
              const viewers = (workspaceViewersByChat[item.conversation_id] || []).filter(
                (v) => Number(v.user_id) !== Number(currentUserId)
              );
              return (
                <div
                  key={item.conversation_id}
                  onClick={() => setSelectedConvId(item.conversation_id)}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    border: isSelected ? "1px solid var(--brand)" : "1px solid var(--border-subtle)",
                    background: isSelected ? "rgba(139, 92, 246, 0.12)" : "var(--bg-surface-alt)",
                    cursor: "pointer",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong>#{item.name || `Channel ${item.conversation_id}`}</strong>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          textTransform: "uppercase",
                          padding: "2px 6px",
                          borderRadius: 999,
                          border: `1px solid ${PRIORITY_COLORS[item.priority] || "#94a3b8"}`,
                          color: PRIORITY_COLORS[item.priority] || "#94a3b8",
                        }}
                      >
                        {item.priority}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--text-secondary)", textTransform: "capitalize" }}>
                        {item.inbox_status}
                      </span>
                      {item.unread_count > 0 && (
                        <span className="vn-unread-badge">{item.unread_count}</span>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <small style={{ color: "var(--text-muted)" }}>
                        <Lock size={11} style={{ verticalAlign: "middle", marginRight: 3 }} />
                        {item.internal_notes_count || 0} notes
                      </small>
                      {onOpenChannel && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenChannel(item.conversation_id);
                          }}
                        >
                          <MessageSquare size={13} /> Open
                        </Button>
                      )}
                    </div>
                  </div>

                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {item.last_message?.content || "No messages yet."}
                  </p>
                  {(item.customer_name || (item.tags && item.tags.length > 0) || viewers.length > 0) && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {viewers.map((v) => {
                        const isDrafting = v.mode === "drafting";
                        return (
                          <span
                            key={`viewer-${v.user_id}`}
                            style={{
                              fontSize: 10.5,
                              padding: "2px 7px",
                              borderRadius: 999,
                              background: isDrafting
                                ? "rgba(245, 158, 11, 0.16)"
                                : "rgba(139, 92, 246, 0.16)",
                              color: isDrafting
                                ? "var(--accent-amber, #f59e0b)"
                                : "var(--brand-soft, #c4b5fd)",
                            }}
                          >
                            {v.name || v.username || "Agent"} ·{" "}
                            {isDrafting ? "drafting…" : "viewing"}
                          </span>
                        );
                      })}
                      {item.customer_name && (
                        <span style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 999, background: "rgba(34,211,238,0.14)", color: "var(--accent-cyan)" }}>
                          Customer: {item.customer_name}
                        </span>
                      )}
                      {(item.tags || []).map((t) => (
                        <span key={t.id} style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 999, border: `1px solid ${t.color}`, color: t.color }}>
                          {t.name}
                        </span>
                      ))}
                    </div>
                  )}

                  <div
                    style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <label style={{ fontSize: 11.5, color: "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <UserCheck size={12} />
                      <select
                        className="vn-auth-input"
                        style={{ padding: "4px 6px", fontSize: 11.5 }}
                        disabled={!canManageInbox}
                        value={item.assigned_to_user_id || ""}
                        onChange={(e) =>
                          updateState(item.conversation_id, {
                            assigned_to_user_id: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                      >
                        <option value="">Unassigned</option>
                        {workspaceMembers.map((m) => (
                          <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>
                        ))}
                      </select>
                    </label>

                    <select
                      className="vn-auth-input"
                      style={{ padding: "4px 6px", fontSize: 11.5 }}
                      disabled={!canManageInbox}
                      value={item.inbox_status}
                      onChange={(e) => updateState(item.conversation_id, { status: e.target.value })}
                    >
                      <option value="open">Open</option>
                      <option value="pending">Pending</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>

                    <select
                      className="vn-auth-input"
                      style={{ padding: "4px 6px", fontSize: 11.5 }}
                      disabled={!canManageInbox}
                      value={item.priority}
                      onChange={(e) => updateState(item.conversation_id, { priority: e.target.value })}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                    <select
                      className="vn-auth-input"
                      style={{ padding: "4px 6px", fontSize: 11.5 }}
                      disabled={!canManageInbox}
                      value={item.customer_id || ""}
                      onChange={async (e) => {
                        try {
                          await API.patch(`/workspaces/${workspaceId}/conversations/${item.conversation_id}/customer`, {
                            customer_id: e.target.value ? Number(e.target.value) : null,
                          });
                          flash("Customer link updated.");
                          loadInbox();
                        } catch (err) {
                          setError(err?.response?.data?.message || "Failed to link customer.");
                        }
                      }}
                    >
                      <option value="">Link customer…</option>
                      {allCustomers.map((c) => (
                        <option key={c.id} value={c.id}>{c.full_name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <aside className="vn-card" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Lock size={16} color="var(--brand-soft)" />
            <div>
              <strong style={{ display: "block", fontSize: 14 }}>Internal Notes</strong>
              <small style={{ color: "var(--text-muted)", fontSize: 11.5 }}>
                Private to workspace members — never sent to external chat participants.
              </small>
            </div>
          </div>

          {!selectedItem ? (
            <p className="vn-modal-status-note">Select a conversation to view or add internal notes.</p>
          ) : (
            <>
              <div style={{ fontSize: 12, color: "var(--accent-cyan)" }}>
                Channel: <strong>#{selectedItem.name || selectedItem.conversation_id}</strong>
              </div>

              {canWriteNotes && (
                <form onSubmit={handleAddNote} style={{ display: "grid", gap: 8 }}>
                  <textarea
                    rows={3}
                    maxLength={4000}
                    placeholder="Add a private team note..."
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    className="vn-auth-input vn-textarea"
                  />
                  <Button type="submit" size="sm" disabled={!newNote.trim()}>
                    <Plus size={14} /> Add Internal Note
                  </Button>
                </form>
              )}

              <div style={{ display: "grid", gap: 8, maxHeight: 360, overflowY: "auto" }}>
                {notesLoading ? (
                  <p className="vn-modal-status-note">Loading notes…</p>
                ) : notes.length === 0 ? (
                  <p className="vn-modal-status-note">No internal notes yet.</p>
                ) : (
                  notes.map((note) => {
                    const canModify = Number(note.author_id) === Number(currentUserId) || isManagerPlus;
                    const isEditing = editingNoteId === note.id;
                    return (
                      <div
                        key={note.id}
                        style={{
                          padding: 10,
                          borderRadius: 10,
                          border: "1px solid var(--border-subtle)",
                          background: "var(--bg-surface-alt)",
                          display: "grid",
                          gap: 6,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <strong style={{ fontSize: 12 }}>{note.author_name}</strong>
                          <small style={{ color: "var(--text-muted)", fontSize: 11 }}>
                            {formatMessageTime(note.created_at)}
                          </small>
                        </div>

                        {isEditing ? (
                          <div style={{ display: "grid", gap: 6 }}>
                            <textarea
                              rows={2}
                              value={editingContent}
                              onChange={(e) => setEditingContent(e.target.value)}
                              className="vn-auth-input vn-textarea"
                            />
                            <div style={{ display: "flex", gap: 6 }}>
                              <Button type="button" size="sm" onClick={() => handleUpdateNote(note.id)}>
                                <CheckCircle2 size={13} /> Save
                              </Button>
                              <Button type="button" size="sm" variant="secondary" onClick={() => setEditingNoteId(null)}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p style={{ margin: 0, fontSize: 12.5, whiteSpace: "pre-wrap" }}>{note.content}</p>
                        )}

                        {canModify && !isEditing && (
                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="vn-icon-btn"
                              aria-label="Edit note"
                              onClick={() => {
                                setEditingNoteId(note.id);
                                setEditingContent(note.content);
                              }}
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              type="button"
                              className="vn-icon-btn"
                              aria-label="Delete note"
                              onClick={() => handleDeleteNote(note.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
