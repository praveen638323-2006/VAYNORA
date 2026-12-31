import { useMemo, useState } from "react";
import { Check, Forward, Search, X } from "lucide-react";
import Modal from "../ui/Modal";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";

function ForwardModal({
  open,
  message,
  conversations = [],
  forwarding = false,
  onClose,
  onConfirmForward,
}) {
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);

  const filteredConversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (!q) return true;
      return (
        conv.name?.toLowerCase().includes(q) ||
        conv.otherUser?.email?.toLowerCase().includes(q)
      );
    });
  }, [conversations, query]);

  if (!open || !message) return null;

  const toggleDestination = (convId) => {
    setSelectedIds((prev) =>
      prev.includes(convId) ? prev.filter((id) => id !== convId) : [...prev, convId]
    );
  };

  const selectedList = conversations.filter((c) =>
    selectedIds.includes(c.conversation_id)
  );

  const handleConfirm = async () => {
    if (!selectedIds.length || forwarding) return;
    await onConfirmForward?.(message, selectedIds);
    setSelectedIds([]);
    setQuery("");
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        setSelectedIds([]);
        setQuery("");
        onClose?.();
      }}
      title="Forward Message"
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div
          style={{
            padding: "8px 12px",
            borderRadius: 10,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-surface-alt)",
            fontSize: 12.5,
            color: "var(--text-secondary)",
          }}
        >
          {message.content || message.attachment?.name || "Message attachment"}
        </div>

        <div className="vn-search-box" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 10, border: "1px solid var(--border-subtle)", background: "var(--bg-input)" }}>
          <Search size={15} color="var(--text-secondary)" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search contacts or groups..."
            aria-label="Search forward destinations"
            style={{ flex: 1, background: "transparent", border: 0, outline: "none", color: "var(--text-primary)", fontSize: 13 }}
          />
        </div>

        {selectedList.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {selectedList.map((conv) => (
              <span
                key={conv.conversation_id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "4px 9px",
                  borderRadius: 999,
                  background: "var(--brand-subtle)",
                  color: "var(--text-primary)",
                  fontSize: 11.5,
                }}
              >
                {conv.name}
                <button
                  type="button"
                  onClick={() => toggleDestination(conv.conversation_id)}
                  aria-label={`Remove ${conv.name}`}
                  style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", padding: 0, display: "grid" }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div style={{ maxHeight: 260, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
          {filteredConversations.length === 0 ? (
            <p style={{ margin: 8, fontSize: 12.5, color: "var(--text-secondary)" }}>
              No matching conversations found.
            </p>
          ) : (
            filteredConversations.map((conv) => {
              const checked = selectedIds.includes(conv.conversation_id);
              return (
                <button
                  key={conv.conversation_id}
                  type="button"
                  onClick={() => toggleDestination(conv.conversation_id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 10,
                    border: `1px solid ${checked ? "var(--brand-primary)" : "var(--border-subtle)"}`,
                    background: checked ? "var(--brand-subtle)" : "var(--bg-surface-alt)",
                    color: "var(--text-primary)",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <Avatar name={conv.name} src={conv.otherUser?.profile_picture} size={34} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ display: "block", fontSize: 13 }}>{conv.name}</strong>
                    <small style={{ color: "var(--text-secondary)", fontSize: 11 }}>
                      {conv.type === "group" ? "Group conversation" : conv.otherUser?.email || "Personal chat"}
                    </small>
                  </div>
                  {checked && <Check size={16} color="var(--accent-cyan)" />}
                </button>
              );
            })
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={forwarding}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!selectedIds.length || forwarding}
            onClick={handleConfirm}
          >
            <Forward size={14} />
            <span>{forwarding ? "Forwarding..." : `Forward (${selectedIds.length})`}</span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default ForwardModal;
