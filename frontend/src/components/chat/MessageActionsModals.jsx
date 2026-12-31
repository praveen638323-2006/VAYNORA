import { useState } from "react";
import Modal from "../ui/Modal";
import Button from "../ui/Button";
import { formatMessageTime } from "../../utils/chatHelpers";

export function ReminderModal({ open, message, saving = false, onClose, onConfirm }) {
  const defaultLocal = () => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const [remindAt, setRemindAt] = useState(defaultLocal);
  const [note, setNote] = useState("");

  if (!open || !message) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!remindAt) return;
    const iso = new Date(remindAt).toISOString();
    const ok = await onConfirm?.(message, { remind_at: iso, note: note.trim() || null });
    if (ok) {
      setNote("");
      onClose?.();
    }
  };

  return (
    <Modal open={open} title="Remind me" subtitle="Private reminder — visible only to you" onClose={onClose}>
      <form onSubmit={handleSubmit} className="vn-modal-form">
        <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--text-secondary)" }}>
          “{(message.content || message.attachment?.name || "Message").slice(0, 140)}”
        </p>
        <div className="vn-auth-field">
          <label htmlFor="vn-remind-at">Remind at</label>
          <input
            id="vn-remind-at"
            type="datetime-local"
            value={remindAt}
            onChange={(e) => setRemindAt(e.target.value)}
            required
            className="vn-auth-input"
          />
        </div>
        <div className="vn-auth-field">
          <label htmlFor="vn-remind-note">Note (optional)</label>
          <input
            id="vn-remind-note"
            type="text"
            maxLength={300}
            placeholder="Follow up on this message..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="vn-auth-input"
          />
        </div>
        <div className="vn-modal-actions">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving || !remindAt}>{saving ? "Saving…" : "Set Reminder"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function TaskCreateModal({ open, message, saving = false, onClose, onConfirm }) {
  const [title, setTitle] = useState(() => (message?.content || "").slice(0, 120));
  const [priority, setPriority] = useState("medium");
  const [dueAt, setDueAt] = useState("");

  if (!open || !message) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    const payload = {
      title: title.trim(),
      description: message.content || null,
      priority,
      source_type: "message",
      conversation_id: message.conversation_id,
      message_id: message.id,
      workspace_id: message.workspace_id || null,
      due_at: dueAt ? new Date(dueAt).toISOString() : null,
    };
    const ok = await onConfirm?.(payload);
    if (ok) {
      setTitle("");
      setDueAt("");
      onClose?.();
    }
  };

  return (
    <Modal open={open} title="Create Task" subtitle="Linked to this message via Shared Task Core" onClose={onClose}>
      <form onSubmit={handleSubmit} className="vn-modal-form">
        <div className="vn-auth-field">
          <label htmlFor="vn-task-title">Task title</label>
          <input
            id="vn-task-title"
            type="text"
            maxLength={200}
            required
            placeholder="What needs to be done?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="vn-auth-input"
          />
        </div>
        <div className="vn-auth-field">
          <label htmlFor="vn-task-priority">Priority</label>
          <select
            id="vn-task-priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="vn-auth-input"
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </div>
        <div className="vn-auth-field">
          <label htmlFor="vn-task-due">Due date (optional)</label>
          <input
            id="vn-task-due"
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            className="vn-auth-input"
          />
        </div>
        <div className="vn-modal-actions">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving || !title.trim()}>{saving ? "Creating…" : "Create Task"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function MessageActivityModal({ open, loading = false, activity = null, error = "", onClose }) {
  if (!open) return null;

  return (
    <Modal open={open} title="Message Activity" subtitle="Authorized delivery, read & interaction details" onClose={onClose}>
      {loading && <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>Loading activity…</p>}
      {error && <p role="alert" className="vn-inline-error">{error}</p>}
      {!loading && !error && activity && (
        <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
          <div className="vn-meta-row"><span>Sender</span><strong>{activity.sender_name || "Unknown"}</strong></div>
          <div className="vn-meta-row"><span>Sent</span><strong>{activity.created_at ? formatMessageTime(activity.created_at) : "—"}</strong></div>
          <div className="vn-meta-row"><span>Edited</span><strong>{activity.is_edited ? formatMessageTime(activity.updated_at) : "No"}</strong></div>
          <div className="vn-meta-row"><span>Pinned</span><strong>{activity.is_pinned ? "Yes" : "No"}</strong></div>
          <div className="vn-meta-row"><span>Forwarded times</span><strong>{activity.forward_count ?? 0}</strong></div>
          <div className="vn-meta-row"><span>Reactions</span><strong>{activity.reaction_count ?? 0}</strong></div>
          <div className="vn-meta-row"><span>Saved by you</span><strong>{activity.is_saved_by_me ? "Yes" : "No"}</strong></div>
          <div>
            <strong>Delivered to ({activity.delivered_to?.length || 0})</strong>
            <p style={{ margin: "4px 0 0", color: "var(--text-secondary)" }}>
              {activity.delivered_to?.length
                ? activity.delivered_to.map((d) => `${d.full_name || "User"} (${formatMessageTime(d.delivered_at)})`).join(", ")
                : "No delivery receipts yet."}
            </p>
          </div>
          <div>
            <strong>Read by ({activity.read_by?.length || 0})</strong>
            <p style={{ margin: "4px 0 0", color: "var(--text-secondary)" }}>
              {activity.read_by?.length
                ? activity.read_by.map((r) => `${r.full_name || "User"} (${formatMessageTime(r.read_at)})`).join(", ")
                : "Not read yet."}
            </p>
          </div>
          {activity.my_reminders?.length > 0 && (
            <div>
              <strong>Your reminders ({activity.my_reminders.length})</strong>
              <p style={{ margin: "4px 0 0", color: "var(--text-secondary)" }}>
                {activity.my_reminders.map((r) => `${new Date(r.remind_at).toLocaleString()} (${r.status})`).join(" · ")}
              </p>
            </div>
          )}
        </div>
      )}
      <div className="vn-modal-actions" style={{ marginTop: 14 }}>
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
