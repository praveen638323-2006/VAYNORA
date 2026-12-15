import { useMemo } from "react";
import {
  ArrowLeft,
  MessageCircle,
  PanelRightClose,
  PanelRightOpen,
  Send,
} from "lucide-react";
import Avatar from "../ui/Avatar";
import EmptyState from "../ui/EmptyState";
import Button from "../ui/Button";
import { SkeletonMessages } from "../ui/Skeleton";
import { groupMessagesByDate } from "../../utils/chatHelpers";
import MessageBubble from "./MessageBubble";

function ChatWindow({
  selectedChat,
  currentUserId,
  messages,
  messagesLoading,
  messageInput,
  onMessageInputChange,
  onSendMessage,
  sending,
  error,
  showDetails,
  onToggleDetails,
  onMobileBack,
  editingMessageId,
  editMessageText,
  updatingMessage,
  onEditMessageTextChange,
  onStartEditing,
  onCancelEditing,
  onUpdateMessage,
  onRequestDeleteMessage,
  onOpenNewChat,
}) {
  const groupedMessages = useMemo(
    () => groupMessagesByDate(messages),
    [messages]
  );

  if (!selectedChat) {
    return (
      <main className="vn-chat-panel">
        <div className="vn-chat-empty-wrap">
          <EmptyState
            icon={MessageCircle}
            title="Select a conversation"
            description="Choose an existing thread from the list or start a new personal or group conversation."
            action={
              <Button onClick={onOpenNewChat} size="sm">
                Start New Chat
              </Button>
            }
          />
        </div>
      </main>
    );
  }

  return (
    <main className="vn-chat-panel" aria-label="Active conversation">
      <header className="vn-chat-header">
        <div className="vn-chat-header-left">
          <button
            type="button"
            className="vn-mobile-back-btn"
            onClick={onMobileBack}
            aria-label="Back to conversations"
          >
            <ArrowLeft size={19} />
          </button>

          <Avatar
            name={selectedChat.name}
            src={selectedChat.otherUser?.profile_picture}
            size={40}
          />

          <div className="vn-chat-contact-meta">
            <h2>{selectedChat.name}</h2>
            <small>
              {selectedChat.type === "group"
                ? `Group · ${selectedChat.participants?.length || 0} members`
                : selectedChat.otherUser?.email || "Personal conversation"}
            </small>
          </div>
        </div>

        <div className="vn-chat-header-actions">
          <button
            type="button"
            className="vn-icon-btn"
            aria-label={showDetails ? "Hide conversation details" : "Show conversation details"}
            title={showDetails ? "Hide details" : "Show details"}
            onClick={onToggleDetails}
          >
            {showDetails ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="vn-inline-error">
          {error}
        </div>
      )}

      <div className="vn-message-list">
        {messagesLoading ? (
          <SkeletonMessages />
        ) : groupedMessages.length === 0 ? (
          <div className="vn-chat-empty-wrap">
            <EmptyState
              icon={MessageCircle}
              title="No messages yet"
              description="Send the first message to start this conversation."
            />
          </div>
        ) : (
          groupedMessages.map((group) => (
            <div key={group.label} className="vn-message-group">
              <div className="vn-date-divider">
                <span>{group.label}</span>
              </div>

              <div className="vn-message-stack">
                {group.items.map((item) => (
                  <MessageBubble
                    key={item.id}
                    item={item}
                    isMine={Number(item.sender_id) === Number(currentUserId)}
                    isGroup={selectedChat.type === "group"}
                    isEditing={editingMessageId === item.id}
                    editText={editMessageText}
                    updating={updatingMessage}
                    onEditTextChange={onEditMessageTextChange}
                    onStartEdit={onStartEditing}
                    onCancelEdit={onCancelEditing}
                    onSaveEdit={onUpdateMessage}
                    onRequestDelete={onRequestDeleteMessage}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <form className="vn-composer" onSubmit={onSendMessage}>
        <input
          type="text"
          placeholder={`Message ${selectedChat.name}...`}
          aria-label="Write your message"
          value={messageInput}
          onChange={(e) => onMessageInputChange(e.target.value)}
        />

        <button
          type="submit"
          className="vn-btn vn-btn-primary vn-send-btn"
          aria-label="Send message"
          disabled={sending || !messageInput.trim()}
        >
          <Send size={16} />
        </button>
      </form>
    </main>
  );
}

export default ChatWindow;
