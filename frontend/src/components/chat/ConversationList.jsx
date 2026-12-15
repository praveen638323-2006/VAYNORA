import { MessageCircle, Plus, Search, Users } from "lucide-react";
import Avatar from "../ui/Avatar";
import EmptyState from "../ui/EmptyState";
import { SkeletonList } from "../ui/Skeleton";
import { formatMessageTime, formatTypingLabel } from "../../utils/chatHelpers";

function ConversationList({
  title,
  conversations,
  activeChatId,
  currentUserId,
  typingByChat = {},
  search,
  onSearchChange,
  activeTab,
  onTabChange,
  onSelectChat,
  onOpenNewChat,
  onOpenNewGroup,
  loading,
}) {
  return (
    <section className="vn-conv-panel" aria-label="Conversations">
      <div className="vn-conv-header">
        <div>
          <p className="vn-eyebrow">CONNECTIONS</p>
          <h1>{title}</h1>
        </div>

        <div className="vn-conv-actions">
          <button
            type="button"
            className="vn-btn vn-btn-primary vn-icon-action"
            aria-label="New personal chat"
            title="New personal chat"
            onClick={onOpenNewChat}
          >
            <Plus size={18} />
          </button>

          <button
            type="button"
            className="vn-btn vn-btn-secondary vn-icon-action"
            aria-label="Create group"
            title="Create group"
            onClick={onOpenNewGroup}
          >
            <Users size={17} />
          </button>
        </div>
      </div>

      <div className="vn-search-box">
        <Search size={16} aria-hidden="true" />
        <input
          type="text"
          placeholder="Search conversations..."
          aria-label="Search conversations"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>

      <div className="vn-tabs" role="tablist" aria-label="Conversation filter">
        {["All", "Unread", "Personal", "Groups"].map((tab) => {
          const isSelected = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`vn-tab-btn ${isSelected ? "active" : ""}`}
              onClick={() => onTabChange(tab)}
            >
              {tab}
            </button>
          );
        })}
      </div>

      <div className="vn-conv-list">
        {loading ? (
          <SkeletonList rows={5} />
        ) : conversations.length > 0 ? (
          conversations.map((chat) => {
            const isSelected = activeChatId === chat.conversation_id;
            const isPersonalOnline =
              chat.type === "personal" && Boolean(chat.otherUser?.is_online);
            const typingNames = Object.values(
              typingByChat[chat.conversation_id] || {}
            );
            const typingPreview = formatTypingLabel(typingNames);

            let previewText =
              chat.type === "group"
                ? `${chat.participants?.length || 0} members`
                : chat.otherUser?.email || "Personal conversation";

            if (typingPreview) {
              previewText = typingPreview;
            } else if (chat.last_message) {
              const prefix =
                Number(chat.last_message.sender_id) === Number(currentUserId)
                  ? "You: "
                  : chat.type === "group" && chat.last_message.sender_name
                    ? `${chat.last_message.sender_name}: `
                    : "";
              previewText = `${prefix}${chat.last_message.content}`;
            }

            const timeText = formatMessageTime(
              chat.last_message?.created_at || chat.last_message_at
            );

            return (
              <button
                key={chat.conversation_id}
                type="button"
                className={`vn-conv-item ${isSelected ? "selected" : ""}`}
                onClick={() => onSelectChat(chat.conversation_id)}
              >
                <div className="vn-avatar-wrap">
                  <Avatar
                    name={chat.name}
                    src={chat.otherUser?.profile_picture}
                    size={42}
                  />
                  {isPersonalOnline && (
                    <span
                      className="vn-presence-dot online"
                      aria-label="Online"
                      title="Online"
                    />
                  )}
                </div>

                <div className="vn-conv-details">
                  <div className="vn-conv-row">
                    <strong>{chat.name}</strong>
                    {timeText ? (
                      <span className="vn-conv-time">{timeText}</span>
                    ) : (
                      <span className="vn-conv-badge">
                        {chat.type === "group" ? "Group" : "Direct"}
                      </span>
                    )}
                  </div>
                  <div className="vn-conv-row vn-conv-sub-row">
                    <p
                      className={`vn-conv-sub ${
                        typingPreview ? "vn-conv-sub--typing" : ""
                      }`}
                    >
                      {previewText}
                    </p>
                    {chat.unread_count > 0 && (
                      <span
                        className="vn-unread-badge"
                        aria-label={`${chat.unread_count} unread messages`}
                      >
                        {chat.unread_count > 99 ? "99+" : chat.unread_count}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        ) : (
          <EmptyState
            icon={MessageCircle}
            title="No conversations found"
            description={
              search.trim()
                ? "Try adjusting your search query or filter tab."
                : activeTab === "Unread"
                  ? "You are all caught up."
                  : "Start a personal chat or create a group to begin."
            }
          />
        )}
      </div>
    </section>
  );
}

export default ConversationList;
