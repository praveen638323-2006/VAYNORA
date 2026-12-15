import {
  Home,
  MessageCircle,
  Users,
  BriefcaseBusiness,
  Sparkles,
  Network,
  Settings,
  LogOut,
} from "lucide-react";
import Avatar from "../ui/Avatar";

const NAV_ITEMS = [
  { id: "home", label: "Home", mobileLabel: "Home", icon: Home, showOnMobile: true },
  { id: "personal", label: "Personal Chats", mobileLabel: "Chats", icon: MessageCircle, showOnMobile: true },
  { id: "groups", label: "Groups", mobileLabel: "Groups", icon: Users, showOnMobile: true },
  { id: "business", label: "Business Workspace", mobileLabel: "Business", icon: BriefcaseBusiness, showOnMobile: false },
  { id: "ai", label: "AI Studio", mobileLabel: "AI", icon: Sparkles, showOnMobile: false },
  { id: "knowledge", label: "Knowledge Space", mobileLabel: "Space", icon: Network, showOnMobile: false },
];

const CONNECTION_LABELS = {
  connected: "Realtime connected",
  reconnecting: "Reconnecting...",
  connecting: "Connecting...",
  error: "Connection error",
  disconnected: "Disconnected",
};

function Sidebar({
  activeNav,
  onSelectNav,
  user,
  onLogout,
  connectionStatus = "disconnected",
}) {
  const statusLabel =
    CONNECTION_LABELS[connectionStatus] || CONNECTION_LABELS.disconnected;

  return (
    <aside className="vn-sidebar" aria-label="Primary navigation">
      <div className="vn-sidebar-top">
        <div className="vn-brand">
          <div className="vn-brand-mark" aria-hidden="true">V</div>
          <div className="vn-brand-text">
            <strong>VAYNORA</strong>
            <small>Workspace</small>
          </div>
        </div>

        <p className="vn-sidebar-section-label">NAVIGATION</p>

        <nav className="vn-nav-list">
          {NAV_ITEMS.map(({ id, label, mobileLabel, icon: Icon, showOnMobile }) => {
            const isActive = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                className={`vn-nav-item ${isActive ? "active" : ""} ${
                  showOnMobile ? "" : "vn-nav-desktop-only"
                }`.trim()}
                onClick={() => onSelectNav(id)}
                title={label}
                aria-current={isActive ? "page" : undefined}
              >
                <Icon size={18} strokeWidth={1.9} />
                <span className="vn-nav-label-full">{label}</span>
                <span className="vn-nav-label-mobile">{mobileLabel}</span>
              </button>
            );
          })}

          <button
            type="button"
            className={`vn-nav-item vn-nav-mobile-only ${
              activeNav === "settings" ? "active" : ""
            }`}
            onClick={() => onSelectNav("settings")}
            title="Settings"
            aria-current={activeNav === "settings" ? "page" : undefined}
          >
            <Settings size={18} strokeWidth={1.9} />
            <span className="vn-nav-label-mobile">Settings</span>
          </button>
        </nav>
      </div>

      <div className="vn-sidebar-bottom">
        <div
          className={`vn-socket-status vn-socket-status--${connectionStatus}`}
          title={statusLabel}
          aria-live="polite"
        >
          <span className="vn-socket-dot" aria-hidden="true" />
          <span className="vn-nav-label-full">{statusLabel}</span>
        </div>

        <button
          type="button"
          className={`vn-nav-item ${activeNav === "settings" ? "active" : ""}`}
          onClick={() => onSelectNav("settings")}
          title="Settings"
          aria-current={activeNav === "settings" ? "page" : undefined}
        >
          <Settings size={18} strokeWidth={1.9} />
          <span className="vn-nav-label-full">Settings</span>
        </button>

        <div className="vn-sidebar-profile">
          <Avatar name={user?.full_name} src={user?.profile_picture} size={36} />

          <div className="vn-sidebar-profile-meta">
            <strong>{user?.full_name || "User"}</strong>
            <small>{user?.email || "Personal Account"}</small>
          </div>

          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
            className="vn-icon-btn"
          >
            <LogOut size={17} />
          </button>
        </div>
      </div>
    </aside>
  );
}

export default Sidebar;
