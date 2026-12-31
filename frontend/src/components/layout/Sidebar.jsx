
import {
  Lock,
  CircleDashed,
  Home,
  MessageCircle,
  Users,
  BriefcaseBusiness,
  FileStack,
  Gamepad2,
  Sparkles,
  Network,
  Settings,
  LogOut,
  Plus,
} from "lucide-react";
import Avatar from "../ui/Avatar";
import { Contact } from "lucide-react";

const PERSONAL_NAV_ITEMS = [
  { id: "home", label: "Home", mobileLabel: "Home", icon: Home, showOnMobile: true },
  { id: "personal", label: "Personal Chats", mobileLabel: "Chats", icon: MessageCircle, showOnMobile: true },

  {
    id: "contacts",
    label: "Contacts",
    mobileLabel: "Contacts",
    icon: Contact,
    showOnMobile: true,
  },

  { id: "groups", label: "Groups", mobileLabel: "Groups", icon: Users, showOnMobile: true },
  { id: "moments", label: "Moments", mobileLabel: "Moments", icon: CircleDashed, showOnMobile: true },
  { id: "archive", label: "Lock Vault", mobileLabel: "Vault", icon: Lock, showOnMobile: false },
];
const BUSINESS_NAV_ITEMS = [
  { id: "business", label: "Business Workspace", mobileLabel: "Business", icon: BriefcaseBusiness, showOnMobile: true },
];

const WORKSPACE_MODULE_ITEMS = [
  { id: "games", label: "Games", mobileLabel: "Games", icon: Gamepad2, showOnMobile: true },
  { id: "ai", label: "AI Studio", mobileLabel: "AI", icon: Sparkles, showOnMobile: false },
  { id: "knowledge", label: "Knowledge Space", mobileLabel: "Space", icon: Network, showOnMobile: false },
  { id: "documents", label: "Document Studio", mobileLabel: "Docs", icon: FileStack, showOnMobile: false },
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
  workspaces = [],
  activeWorkspace = null,
  pendingInviteCount = 0,
  onSwitchWorkspace,
  onOpenCreateWorkspace,
}) {
  const statusLabel =
    CONNECTION_LABELS[connectionStatus] || CONNECTION_LABELS.disconnected;

  const isBusinessMode = activeNav === "business";

  const allNavItems = [
    ...PERSONAL_NAV_ITEMS,
    ...BUSINESS_NAV_ITEMS,
    ...WORKSPACE_MODULE_ITEMS,
  ];

  const renderNavButton = ({
    id,
    label,
    mobileLabel,
    icon: Icon,
    showOnMobile,
  }) => {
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

        {id === "business" && pendingInviteCount > 0 && (
          <span
            className="vn-unread-badge"
            title={`${pendingInviteCount} pending invitation(s)`}
          >
            {pendingInviteCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside className="vn-sidebar" aria-label="Primary navigation">
      <div className="vn-sidebar-top">
        <div className="vn-brand">
          <div className="vn-brand-mark" aria-hidden="true">V</div>
          <div className="vn-brand-text">
            <strong>VAYNORA</strong>
            <small>{isBusinessMode ? "Business Suite" : "Personal Hub"}</small>
          </div>
        </div>

        <div className="vn-context-switcher" aria-label="Workspace switcher">
          <div
            className="vn-context-mode-pills"
            role="group"
            aria-label="Experience context"
          >
            <button
              type="button"
              className={`vn-context-pill ${!isBusinessMode ? "active" : ""}`}
              onClick={() => {
                if (isBusinessMode) onSelectNav("personal");
              }}
            >
              Personal
            </button>

            <button
              type="button"
              className={`vn-context-pill ${isBusinessMode ? "active" : ""}`}
              onClick={() => onSelectNav("business")}
            >
              Business
            </button>
          </div>

          {workspaces.length > 0 ? (
            <div className="vn-ws-sidebar-select-row">
              <select
                aria-label="Active business workspace"
                className="vn-ws-sidebar-select"
                value={activeWorkspace?.id || ""}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  if (onSwitchWorkspace) onSwitchWorkspace(nextId);
                  onSelectNav("business");
                }}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>

              {onOpenCreateWorkspace && (
                <button
                  type="button"
                  className="vn-ws-sidebar-add-btn"
                  onClick={onOpenCreateWorkspace}
                  title="New Business Workspace"
                  aria-label="New Business Workspace"
                >
                  <Plus size={14} />
                </button>
              )}
            </div>
          ) : (
            onOpenCreateWorkspace && (
              <button
                type="button"
                className="vn-ws-sidebar-cta"
                onClick={onOpenCreateWorkspace}
              >
                <Plus size={13} />
                <span>New Business Workspace</span>
              </button>
            )
          )}
        </div>

        <p className="vn-sidebar-section-label">PERSONAL</p>
        <nav
          className="vn-nav-list vn-nav-desktop-sections"
          aria-label="Personal navigation"
        >
          {PERSONAL_NAV_ITEMS.map(renderNavButton)}
        </nav>

        <p className="vn-sidebar-section-label vn-sidebar-section-gap">
          BUSINESS
        </p>
        <nav
          className="vn-nav-list vn-nav-desktop-sections"
          aria-label="Business navigation"
        >
          {BUSINESS_NAV_ITEMS.map(renderNavButton)}
        </nav>

        <p className="vn-sidebar-section-label vn-sidebar-section-gap">
          MODULES
        </p>
        <nav
          className="vn-nav-list vn-nav-desktop-sections"
          aria-label="Workspace modules"
        >
          {WORKSPACE_MODULE_ITEMS.map(renderNavButton)}
        </nav>

        <nav
          className="vn-nav-list vn-nav-mobile-bar"
          aria-label="Mobile navigation"
        >
          {allNavItems.map(renderNavButton)}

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
          className={`vn-nav-item ${
            activeNav === "settings" ? "active" : ""
          }`}
          onClick={() => onSelectNav("settings")}
          title="Settings"
          aria-current={activeNav === "settings" ? "page" : undefined}
        >
          <Settings size={18} strokeWidth={1.9} />
          <span className="vn-nav-label-full">Settings</span>
        </button>

        <div className="vn-sidebar-profile">
          <button
            type="button"
            onClick={() => onSelectNav("settings")}
            title="Open your profile settings"
            aria-label="Open your profile settings"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              flex: 1,
              minWidth: 0,
              border: 0,
              padding: 0,
              background: "transparent",
              color: "inherit",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <Avatar
              name={user?.full_name}
              src={user?.profile_picture}
              size={36}
            />

            <div className="vn-sidebar-profile-meta">
              <strong>{user?.full_name || "User"}</strong>
              <small>
                {user?.account_type === "business"
                  ? "Business Account"
                  : user?.email || "Personal Account"}
              </small>
            </div>
          </button>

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
