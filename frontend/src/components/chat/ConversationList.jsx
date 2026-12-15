import { MessageCircle, Plus, Search, Users } from "lucide-react";
import Avatar from "../ui/Avatar";
import EmptyState from "../ui/EmptyState";
import { SkeletonList } from "../ui/Skeleton";

function ConversationList({
  title,
  conversations,
  activeChatId,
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
        {["All", "Personal", "Groups"].map((tab) => {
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
            return (
              <button
                key={chat.conversation_id}
                type="button"
                className={`vn-conv-item ${isSelected ? "selected" : ""}`}
                onClick={() => onSelectChat(chat.conversation_id)}
              >
                <Avatar
                  name={chat.name}
                  src={chat.otherUser?.profile_picture}
                  size={42}
                />

                <div className="vn-conv-details">
                  <div className="vn-conv-row">
                    <strong>{chat.name}</strong>
                    <span className="vn-conv-badge">
                      {chat.type === "group" ? "Group" : "Direct"}
                    </span>
                  </div>
                  <p className="vn-conv-sub">
                    {chat.type === "group"
                      ? `${chat.participants?.length || 0} members`
                      : chat.otherUser?.email || "Personal conversation"}
                  </p>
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
                : "Start a personal chat or create a group to begin."
            }
          />
        )}
      </div>
    </section>
  );
}

export default ConversationList;
