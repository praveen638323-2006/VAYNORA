import { Bookmark, FileText, Image as ImageIcon, Pin } from "lucide-react";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import Modal from "../ui/Modal";
import { formatMessageTime } from "../../utils/chatHelpers";

function renderTypeBadge(m) {
  const mime = String(m?.attachment?.mime_type || "").toLowerCase();
  const isImg = mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(m?.attachment?.name || "");
  if (isImg) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--accent-cyan)" }}>
        <ImageIcon size={12} /> Image
      </span>
    );
  }
  if (m?.attachment || m?.message_type === "file") {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--brand-soft)" }}>
        <FileText size={12} /> File
      </span>
    );
  }
  return <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>Text</span>;
}

export function PinnedMessagesModal({
  open,
  items = [],
  loading = false,
  error = "",
  conversationId,
  onClose,
  onJumpToMessage,
  onUnpin,
}) {
  if (!open) return null;

  return (
    <Modal
      open={open}
      title={`Pinned Messages (${items.length})`}
      subtitle="Click any pinned message to jump to it in this chat"
      onClose={onClose}
    >
      {loading ? (
        <p style={{ margin: "12px 0", fontSize: 13, color: "var(--text-secondary)" }}>
          Loading pinned messages…
        </p>
      ) : error ? (
        <p role="alert" className="vn-inline-error" style={{ margin: "10px 0" }}>
          {error}
        </p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Pin}
          title="No pinned messages"
          description="Pin important messages in this conversation to keep them easy to find."
        />
      ) : (
        <div style={{ display: "grid", gap: 8, maxHeight: "55vh", overflowY: "auto" }}>
          {items.map((m) => (
            <div
              key={m.id}
              className="vn-card"
              style={{
                padding: "10px 12px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 10,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  onClose?.();
                  onJumpToMessage?.(m.conversation_id ?? conversationId, m.id);
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: 0,
                  background: "transparent",
                  color: "inherit",
                  textAlign: "left",
                  padding: 0,
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-secondary)", marginBottom: 4 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <strong style={{ color: "var(--brand-soft)" }}>{m.sender_name || "Member"}</strong>
                    {renderTypeBadge(m)}
                  </span>
                  <span>{formatMessageTime(m.created_at)}</span>
                </div>
                <p style={{ margin: 0, fontSize: 13, overflowWrap: "anywhere" }}>
                  {m.content || m.attachment?.name || "Pinned attachment"}
                </p>
              </button>
              {onUnpin && (
                <Button size="sm" variant="secondary" onClick={() => onUnpin(m)}>
                  Unpin
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="vn-modal-actions" style={{ marginTop: 14 }}>
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

export function SavedMessagesModal({
  open,
  items = [],
  conversationId,
  onClose,
  onJumpToMessage,
  onUnsave,
}) {
  if (!open) return null;

  return (
    <Modal
      open={open}
      title={`Saved Messages (${items.length})`}
      subtitle="Messages you saved in this conversation"
      onClose={onClose}
    >
      {items.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="No saved messages in this chat"
          description="Use the message menu to save messages for quick reference."
        />
      ) : (
        <div style={{ display: "grid", gap: 8, maxHeight: "55vh", overflowY: "auto" }}>
          {items.map((entry) => {
            const m = entry?.message || entry;
            return (
              <div
                key={entry?.saved_id ?? m.id}
                className="vn-card"
                style={{
                  padding: "10px 12px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 10,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onJumpToMessage?.(m.conversation_id ?? conversationId, m.id);
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    border: 0,
                    background: "transparent",
                    color: "inherit",
                    textAlign: "left",
                    padding: 0,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-secondary)", marginBottom: 4 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <strong style={{ color: "var(--accent-cyan)" }}>{m.sender_name || "Member"}</strong>
                      {renderTypeBadge(m)}
                    </span>
                    <span>{formatMessageTime(m.created_at)}</span>
                  </div>
                  <p style={{ margin: 0, fontSize: 13, overflowWrap: "anywhere" }}>
                    {m.content || m.attachment?.name || "Saved attachment"}
                  </p>
                </button>
                {onUnsave && (
                  <Button size="sm" variant="secondary" onClick={() => onUnsave(m)}>
                    Remove
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="vn-modal-actions" style={{ marginTop: 14 }}>
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
