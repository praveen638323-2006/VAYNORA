import { CheckCheck, Pencil, Trash2 } from "lucide-react";
import { formatMessageTime } from "../../utils/chatHelpers";

function MessageBubble({
  item,
  isMine,
  isGroup,
  isEditing,
  editText,
  updating,
  onEditTextChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onRequestDelete,
}) {
  const time = formatMessageTime(item.created_at);

  return (
    <div className={`vn-message-row ${isMine ? "sent" : "received"}`}>
      <div className="vn-message-bubble">
        {!isMine && isGroup && item.sender_name && (
          <span className="vn-message-sender">{item.sender_name}</span>
        )}

        {isEditing ? (
          <div className="vn-message-edit-box">
            <input
              type="text"
              aria-label="Edit message"
              value={editText}
              onChange={(e) => onEditTextChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onCancelEdit();
                if (e.key === "Enter" && editText.trim() && !updating) {
                  e.preventDefault();
                  onSaveEdit(item.id);
                }
              }}
              autoFocus
            />

            <div className="vn-message-edit-actions">
              <button
                type="button"
                className="vn-btn vn-btn-secondary vn-btn-sm"
                onClick={onCancelEdit}
              >
                Cancel
              </button>
              <button
                type="button"
                className="vn-btn vn-btn-primary vn-btn-sm"
                disabled={updating || !editText.trim()}
                onClick={() => onSaveEdit(item.id)}
              >
                {updating ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="vn-message-text">{item.content}</p>

            <div className="vn-message-meta">
              {item.updated_at && <span className="vn-edited-tag">(edited)</span>}
              <span>{time}</span>
              {isMine && <CheckCheck size={13} aria-hidden="true" />}
            </div>

            {isMine && (
              <div className="vn-message-actions">
                <button
                  type="button"
                  title="Edit message"
                  aria-label="Edit message"
                  onClick={() => onStartEdit(item)}
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  title="Delete message"
                  aria-label="Delete message"
                  onClick={() => onRequestDelete(item)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default MessageBubble;
