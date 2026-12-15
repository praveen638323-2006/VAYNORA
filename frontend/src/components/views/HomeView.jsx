import { ArrowRight, MessageCircle, Plus, Settings, Users } from "lucide-react";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";

function HomeView({
  user,
  conversations,
  onOpenChat,
  onOpenNewChat,
  onOpenNewGroup,
  onNavigate,
}) {
  const personalCount = conversations.filter(
    (c) => c.type === "personal"
  ).length;
  const groupCount = conversations.filter((c) => c.type === "group").length;

  return (
    <main className="vn-workspace-view" aria-label="Workspace Home">
      <div className="vn-view-container">
        <header className="vn-view-header">
          <div>
            <p className="vn-eyebrow">VAYNORA WORKSPACE</p>
            <h1>Welcome back, {user?.full_name || "User"}</h1>
            <p className="vn-view-subtitle">
              Your personal and group communications in one focused workspace.
            </p>
          </div>

          <div className="vn-view-header-actions">
            <Button size="sm" onClick={onOpenNewChat}>
              <Plus size={16} />
              <span>New Chat</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={onOpenNewGroup}>
              <Users size={16} />
              <span>New Group</span>
            </Button>
          </div>
        </header>

        <section className="vn-stat-grid" aria-label="Workspace summary">
          <div className="vn-card vn-stat-card">
            <span className="vn-stat-label">Total Conversations</span>
            <strong className="vn-stat-value">{conversations.length}</strong>
          </div>
          <div className="vn-card vn-stat-card">
            <span className="vn-stat-label">Personal Chats</span>
            <strong className="vn-stat-value">{personalCount}</strong>
          </div>
          <div className="vn-card vn-stat-card">
            <span className="vn-stat-label">Active Groups</span>
            <strong className="vn-stat-value">{groupCount}</strong>
          </div>
        </section>

        <section className="vn-card vn-home-recent">
          <div className="vn-card-header">
            <h2>Recent Conversations</h2>
            <button
              type="button"
              className="vn-text-action"
              onClick={() => onNavigate("personal")}
            >
              <span>Open Messenger</span>
              <ArrowRight size={14} />
            </button>
          </div>

          {conversations.length === 0 ? (
            <EmptyState
              icon={MessageCircle}
              title="No conversations yet"
              description="Create your first personal chat or group to start collaborating."
              action={
                <Button size="sm" onClick={onOpenNewChat}>
                  Start a Conversation
                </Button>
              }
            />
          ) : (
            <div className="vn-recent-list">
              {conversations.slice(0, 6).map((chat) => (
                <button
                  key={chat.conversation_id}
                  type="button"
                  className="vn-recent-row"
                  onClick={() => {
                    onOpenChat(chat.conversation_id);
                    onNavigate(chat.type === "group" ? "groups" : "personal");
                  }}
                >
                  <Avatar
                    name={chat.name}
                    src={chat.otherUser?.profile_picture}
                    size={40}
                  />
                  <div className="vn-recent-meta">
                    <strong>{chat.name}</strong>
                    <small>
                      {chat.type === "group"
                        ? `Group · ${chat.participants?.length || 0} members`
                        : chat.otherUser?.email || "Personal chat"}
                    </small>
                  </div>
                  <ArrowRight size={16} color="var(--text-muted)" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="vn-card vn-home-settings-banner">
          <div>
            <h3>Personalize Your Workspace</h3>
            <p>
              Switch between Midnight Violet, Ocean Blue, Emerald Dark, and Warm
              Light themes or update your profile details.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onNavigate("settings")}
          >
            <Settings size={15} />
            <span>Open Settings</span>
          </Button>
        </section>
      </div>
    </main>
  );
}

export default HomeView;
