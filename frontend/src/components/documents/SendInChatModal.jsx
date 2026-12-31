import { useMemo, useState } from "react";
import { Check, FileText, Search, Send, Users, X } from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import { formatDocBytes } from "../../utils/documentStudioHelpers";

export default function SendInChatModal({
  open,
  file,
  conversations = [],
  onClose,
  onSent,
}) {
  const [searchQ, setSearchQ] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [caption, setCaption] = useState("");
  const [sending, setSending] = useState(false);
  const [progressMap, setProgressMap] = useState({});
  const [error, setError] = useState("");
  const [doneSummary, setDoneSummary] = useState(null);

  const filteredPersonal = useMemo(
    () =>
      conversations.filter(
        (c) =>
          c.type === "personal" &&
          (!searchQ.trim() ||
            String(c.name || "").toLowerCase().includes(searchQ.trim().toLowerCase()))
      ),
    [conversations, searchQ]
  );

  const filteredGroups = useMemo(
    () =>
      conversations.filter(
        (c) =>
          c.type === "group" &&
          (!searchQ.trim() ||
            String(c.name || "").toLowerCase().includes(searchQ.trim().toLowerCase()))
      ),
    [conversations, searchQ]
  );

  if (!open || !file) return null;

  const toggleRecipient = (convId) => {
    if (sending) return;
    setSelectedIds((prev) =>
      prev.includes(convId) ? prev.filter((id) => id !== convId) : [...prev, convId]
    );
  };

  const selectedChats = conversations.filter((c) => selectedIds.includes(c.conversation_id));

  const handleSend = async () => {
    if (!selectedIds.length || sending) return;
    setSending(true);
    setError("");
    setDoneSummary(null);

    let okCount = 0;
    let failCount = 0;
    for (const convId of selectedIds) {
      setProgressMap((prev) => ({ ...prev, [convId]: { status: "uploading", pct: 10 } }));
      try {
        const fd = new FormData();
        fd.append("file", file, file.name);
        fd.append("message_type", "file");
        if (caption.trim()) fd.append("caption", caption.trim().slice(0, 2000));
        await API.post(`/conversations/${convId}/attachments`, fd, {
          headers: { "Content-Type": "multipart/form-data" },
          onUploadProgress: (ev) => {
            if (ev.total) {
              const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
              setProgressMap((prev) => ({ ...prev, [convId]: { status: "uploading", pct } }));
            }
          },
        });
        setProgressMap((prev) => ({ ...prev, [convId]: { status: "sent", pct: 100 } }));
        okCount += 1;
      } catch (err) {
        failCount += 1;
        setProgressMap((prev) => ({
          ...prev,
          [convId]: {
            status: "error",
            pct: 0,
            error: err?.response?.data?.message || "Upload failed",
          },
        }));
      }
    }

    setSending(false);
    setDoneSummary({ okCount, failCount });
    if (okCount > 0) onSent?.();
  };

  const renderRow = (chat) => {
    const isChecked = selectedIds.includes(chat.conversation_id);
    const prog = progressMap[chat.conversation_id];
    return (
      <button
        key={chat.conversation_id}
        type="button"
        disabled={sending}
        onClick={() => toggleRecipient(chat.conversation_id)}
        className={`vn-ds-recipient-row${isChecked ? " selected" : ""}`}
      >
        <Avatar
          name={chat.name}
          src={chat.otherUser?.profile_picture}
          size={36}
        />
        <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
          <strong style={{ display: "block", fontSize: 13 }}>{chat.name}</strong>
          <small style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>
            {chat.type === "group"
              ? `${chat.participants?.length || 0} members`
              : chat.otherUser?.email || "Personal chat"}
          </small>
          {prog?.status === "uploading" && (
            <small style={{ display: "block", color: "var(--accent-cyan)", fontSize: 11 }}>
              Uploading… {prog.pct}%
            </small>
          )}
          {prog?.status === "sent" && (
            <small style={{ display: "block", color: "#6ee7b7", fontSize: 11 }}>
              Sent successfully
            </small>
          )}
          {prog?.status === "error" && (
            <small style={{ display: "block", color: "#fca5a5", fontSize: 11 }}>
              {prog.error}
            </small>
          )}
        </div>
        <span className={`vn-ds-check${isChecked ? " checked" : ""}`}>
          {isChecked && <Check size={13} />}
        </span>
      </button>
    );
  };

  return (
    <div
      className="vn-comm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Send document in chat"
      onClick={() => !sending && onClose?.()}
    >
      <div className="vn-ds-modal" onClick={(e) => e.stopPropagation()}>
        <header className="vn-comm-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Send size={18} color="var(--brand-soft)" />
            <div>
              <strong style={{ display: "block", fontSize: 15 }}>Send in Chat</strong>
              <small style={{ color: "var(--text-secondary)", fontSize: 12 }}>
                Encrypted delivery to personal and group chats
              </small>
            </div>
          </div>
          <button type="button" className="vn-icon-btn" disabled={sending} onClick={() => onClose?.()}>
            <X size={18} />
          </button>
        </header>

        <div className="vn-ds-file-summary">
          <FileText size={24} color="var(--accent-cyan)" />
          <div style={{ minWidth: 0, flex: 1 }}>
            <strong style={{ display: "block", fontSize: 13.5 }}>{file.name}</strong>
            <small style={{ color: "var(--text-secondary)" }}>
              {file.type || "Document"} · {formatDocBytes(file.size)}
            </small>
          </div>
        </div>

        <div style={{ position: "relative" }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            type="text"
            placeholder="Search personal contacts or groups..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            className="vn-auth-input"
            style={{ paddingLeft: 30, width: "100%" }}
          />
        </div>

        {selectedChats.length > 0 && (
          <div className="vn-ds-selected-chips">
            <small style={{ color: "var(--accent-cyan)", fontWeight: 600 }}>
              {selectedChats.length} selected:
            </small>
            {selectedChats.map((c) => (
              <span key={c.conversation_id} className="vn-ds-chip">
                {c.name}
                <button type="button" disabled={sending} onClick={() => toggleRecipient(c.conversation_id)}>
                  <X size={11} />
                </button>
              </span>
            ))}
            <button
              type="button"
              disabled={sending}
              onClick={() => setSelectedIds([])}
              style={{ border: 0, background: "transparent", color: "var(--text-muted)", fontSize: 11.5, cursor: "pointer" }}
            >
              Clear
            </button>
          </div>
        )}

        <div className="vn-ds-recipient-list">
          {filteredPersonal.length > 0 && (
            <div>
              <p className="vn-eyebrow" style={{ margin: "4px 0 6px" }}>Personal Chats</p>
              <div style={{ display: "grid", gap: 6 }}>{filteredPersonal.map(renderRow)}</div>
            </div>
          )}
          {filteredGroups.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <p className="vn-eyebrow" style={{ margin: "4px 0 6px", display: "flex", alignItems: "center", gap: 5 }}>
                <Users size={12} /> Group Chats
              </p>
              <div style={{ display: "grid", gap: 6 }}>{filteredGroups.map(renderRow)}</div>
            </div>
          )}
          {!filteredPersonal.length && !filteredGroups.length && (
            <p className="vn-modal-status-note">No matching conversations found.</p>
          )}
        </div>

        <input
          type="text"
          maxLength={2000}
          placeholder="Optional caption / message..."
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          className="vn-auth-input"
          disabled={sending}
        />

        {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
        {doneSummary && (
          <p role="status" style={{ margin: 0, fontSize: 12.5, color: doneSummary.failCount ? "#fbbf24" : "#6ee7b7" }}>
            Delivered to {doneSummary.okCount} chat(s){doneSummary.failCount ? `, ${doneSummary.failCount} failed.` : "."}
          </p>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button type="button" variant="secondary" disabled={sending} onClick={() => onClose?.()}>
            {doneSummary?.okCount ? "Close" : "Cancel"}
          </Button>
          <Button type="button" disabled={sending || !selectedIds.length} onClick={handleSend}>
            <Send size={14} /> {sending ? "Sending…" : `Send to ${selectedIds.length || 0} Chat(s)`}
          </Button>
        </div>
      </div>
    </div>
  );
}
