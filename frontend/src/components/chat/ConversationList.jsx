import { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CheckSquare,
  Eraser,
  Lock,
  MessageCircle,
  MoreVertical,
  Plus,
  Search,
  Square,
  Users,
} from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmptyState from "../ui/EmptyState";
import PersonalChatPasswordModal from "./PersonalChatPasswordModal";
import { SkeletonList } from "../ui/Skeleton";
import { formatMessageTime, formatTypingLabel } from "../../utils/chatHelpers";

function ConversationList({
  title,
  conversations,
  allConversations = null,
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
  onClearChats,
  onArchiveChanged,
  loading,
}) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearingBusy, setClearingBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [lockedOverrides, setLockedOverrides] = useState({});
  const [pendingLockChatId, setPendingLockChatId] = useState(null);
  const [pcModalMode, setPcModalMode] = useState(null); // setup | null
  const menuRef = useRef(null);

  const isChatLocked = (chat) =>
    Object.prototype.hasOwnProperty.call(lockedOverrides, chat.conversation_id)
      ? Boolean(lockedOverrides[chat.conversation_id])
      : Boolean(chat.is_locked);

  const isChatArchived = (chat) => Boolean(chat.is_archived);

  // Use allConversations (unfiltered by active/archive) for the Archived tab so
  // every archived Personal & Group chat appears immediately without losing Lock Vault separation.
  const sourcePool = Array.isArray(allConversations) ? allConversations : conversations;
  const unlockedAll = sourcePool.filter((c) => !isChatLocked(c));
  const unlockedActive = conversations.filter((c) => !isChatLocked(c));
  const normalizedSearch = (search || "").trim().toLowerCase();

  const archivedConversations = unlockedAll.filter((c) => isChatArchived(c));
  const archivedCount = archivedConversations.length;
  const displayedConversations = showArchived
    ? archivedConversations.filter(
        (c) =>
          !normalizedSearch ||
          (c.name || "").toLowerCase().includes(normalizedSearch)
      )
    : unlockedActive.filter((c) => !isChatArchived(c));

  const performLockChat = async (convId) => {
    try {
      await API.post(`/lock-vault/conversations/${convId}/lock`, { is_locked: true });
      setLockedOverrides((prev) => ({ ...prev, [convId]: true }));
      window.dispatchEvent(new CustomEvent("vaynora:lock-vault-updated"));
    } catch (err) {
      if (err?.response?.data?.setup_required) {
        setPendingLockChatId(convId);
        setPcModalMode("setup");
      }
    }
  };

  const handleToggleArchiveChat = async (chat) => {
    if (!chat?.conversation_id) return;
    const nextArchived = !isChatArchived(chat);
    try {
      const res = await API.patch(`/conversations/${chat.conversation_id}/archive`, {
        is_archived: nextArchived,
      });
      onArchiveChanged?.(
        chat.conversation_id,
        nextArchived,
        res.data?.archived_at || null
      );
      setOptionsOpen(false);
    } catch {
      // Preserve existing state on failure
    }
  };

  useEffect(() => {
    if (!optionsOpen) return undefined;
    const handleOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) {
        setOptionsOpen(false);
      }
    };
    const handleKey = (event) => {
      if (event.key === "Escape") setOptionsOpen(false);
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [optionsOpen]);

  const toggleChatSelection = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const enterSelectMode = () => {
    setOptionsOpen(false);
    setSelectionMode(true);
    setSelectedIds([]);
  };

  const cancelSelection = () => {
    setSelectionMode(false);
    setSelectedIds([]);
  };

  const selectAllVisible = () => {
    setSelectedIds(displayedConversations.map((c) => c.conversation_id));
  };

  const deselectAll = () => {
    setSelectedIds([]);
  };

  const openClearChatFlow = () => {
    setOptionsOpen(false);
    if (selectionMode && selectedIds.length > 0) {
      setClearConfirmOpen(true);
      return;
    }
    if (activeChatId != null && !selectionMode) {
      setSelectedIds([activeChatId]);
      setClearConfirmOpen(true);
      return;
    }
    setSelectionMode(true);
  };

  const handleConfirmClear = async () => {
    if (!selectedIds.length || clearingBusy || !onClearChats) return;
    setClearingBusy(true);
    try {
      await onClearChats(selectedIds);
      setClearConfirmOpen(false);
      setSelectionMode(false);
      setSelectedIds([]);
    } finally {
      setClearingBusy(false);
    }
  };

  return (
    <section className="vn-conv-panel" aria-label="Conversations">
      <div className="vn-conv-header">
        <div>
          <p className="vn-eyebrow">CONNECTIONS</p>
          <h1>{title}</h1>
        </div>

        <div className="vn-conv-actions" style={{ position: "relative" }} ref={menuRef}>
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

          <button
            type="button"
            className="vn-btn vn-btn-secondary vn-icon-action"
            aria-label="Chat options"
            aria-expanded={optionsOpen}
            title="Chat options"
            onClick={() => setOptionsOpen((open) => !open)}
          >
            <MoreVertical size={17} />
          </button>

          {optionsOpen && (
            <div
              role="menu"
              aria-label="Chat options menu"
              className="vn-card"
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                right: 0,
                minWidth: 170,
                padding: 6,
                zIndex: 120,
                display: "grid",
                gap: 2,
                boxShadow: "0 14px 34px rgba(0, 0, 0, 0.35)",
              }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={enterSelectMode}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  border: 0,
                  borderRadius: 8,
                  background: "transparent",
                  color: "var(--text-primary)",
                  fontSize: 13,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <CheckSquare size={15} /> Select Chat
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={openClearChatFlow}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  border: 0,
                  borderRadius: 8,
                  background: "transparent",
                  color: "var(--text-primary)",
                  fontSize: 13,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <Eraser size={15} /> Clear Chat
              </button>
              {activeChatId != null && (() => {
                const activeChat = sourcePool.find((c) => c.conversation_id === activeChatId);
                if (!activeChat) return null;
                const arch = isChatArchived(activeChat);
                return (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleToggleArchiveChat(activeChat)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 10px",
                      border: 0,
                      borderRadius: 8,
                      background: "transparent",
                      color: "var(--text-primary)",
                      fontSize: 13,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    {arch ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                    {arch ? "Unarchive Chat" : "Archive Chat"}
                  </button>
                );
              })()}
              {activeChatId != null && (() => {
                const activeChat = sourcePool.find((c) => c.conversation_id === activeChatId);
                if (!activeChat) return null;
                return (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOptionsOpen(false);
                      performLockChat(activeChat.conversation_id);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 10px",
                      border: 0,
                      borderRadius: 8,
                      background: "transparent",
                      color: "var(--brand-soft)",
                      fontSize: 13,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <Lock size={15} /> Lock Chat
                  </button>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {selectionMode && (
        <div
          role="region"
          aria-label="Chat selection toolbar"
          style={{
            padding: "8px 12px",
            marginBottom: 10,
            borderRadius: 10,
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-surface-alt)",
            display: "grid",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
            <strong>{selectedIds.length} selected</strong>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" onClick={selectAllVisible} style={{ border: 0, background: "transparent", color: "var(--brand-soft)", cursor: "pointer", fontSize: 12 }}>
                Select All
              </button>
              <button type="button" onClick={deselectAll} style={{ border: 0, background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 12 }}>
                Deselect All
              </button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button size="sm" variant="secondary" onClick={cancelSelection}>
              Cancel
            </Button>
            {onClearChats && (
              <Button
                size="sm"
                disabled={selectedIds.length === 0 || clearingBusy}
                onClick={() => setClearConfirmOpen(true)}
              >
                <Eraser size={13} /> Clear ({selectedIds.length})
              </Button>
            )}
          </div>
        </div>
      )}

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
          const isSelected = !showArchived && activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`vn-tab-btn ${isSelected ? "active" : ""}`}
              onClick={() => {
                setShowArchived(false);
                onTabChange(tab);
              }}
            >
              {tab}
            </button>
          );
        })}
        <button
          type="button"
          role="tab"
          aria-selected={showArchived}
          aria-label="Open Archived Chats"
          title="Archived Chats"
          className={`vn-tab-btn vn-tab-btn--archive ${showArchived ? "active" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            setShowArchived((prev) => !prev);
          }}
        >
          <Archive size={14} aria-hidden="true" />
          <span>Archived{archivedCount > 0 ? ` (${archivedCount})` : ""}</span>
        </button>
      </div>

      <div className="vn-conv-list">
        {loading ? (
          <SkeletonList rows={5} />
        ) : displayedConversations.length > 0 ? (
          displayedConversations.map((chat) => {
            const isChecked = selectedIds.includes(chat.conversation_id);
            const isSelected = selectionMode
              ? isChecked
              : activeChatId === chat.conversation_id;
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
                aria-pressed={selectionMode ? isChecked : undefined}
                className={`vn-conv-item ${isSelected ? "selected" : ""}`}
                onClick={() => {
                  if (selectionMode) {
                    toggleChatSelection(chat.conversation_id);
                  } else {
                    onSelectChat(chat.conversation_id);
                  }
                }}
              >
                {selectionMode && (
                  <span aria-hidden="true" style={{ display: "inline-flex", color: isChecked ? "var(--brand-soft)" : "var(--text-secondary)", marginRight: 2 }}>
                    {isChecked ? <CheckSquare size={17} /> : <Square size={17} />}
                  </span>
                )}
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
                      {showArchived && chat.archived_at
                        ? `Archived ${formatMessageTime(chat.archived_at)} · ${previewText}`
                        : previewText}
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
            icon={showArchived ? Archive : MessageCircle}
            title={
              showArchived
                ? normalizedSearch
                  ? "No matching archived conversations"
                  : "No archived conversations"
                : "No conversations found"
            }
            description={
              showArchived
                ? normalizedSearch
                  ? "Try a different search query in Archived Chats."
                  : "Archive any personal or group chat to keep it here."
                : search.trim()
                  ? "Try adjusting your search query or filter tab."
                  : activeTab === "Unread"
                    ? "You are all caught up."
                    : "Start a personal chat or create a group to begin."
            }
          />
        )}
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="Clear chat for you?"
        message={`This will hide all current messages in ${selectedIds.length} conversation(s) strictly from YOUR chat view. Other participants, encrypted message records, contacts, and group membership will NOT be deleted.`}
        confirmLabel={clearingBusy ? "Clearing…" : "Clear Chat"}
        danger
        loading={clearingBusy}
        onConfirm={handleConfirmClear}
        onCancel={() => setClearConfirmOpen(false)}
      />

      <PersonalChatPasswordModal
        open={Boolean(pcModalMode)}
        mode={pcModalMode || "setup"}
        onClose={() => {
          setPcModalMode(null);
          setPendingLockChatId(null);
        }}
        onSuccess={async () => {
          const targetId = pendingLockChatId;
          setPendingLockChatId(null);
          if (targetId != null) {
            await performLockChat(targetId);
          }
        }}
      />
    </section>
  );
}

export default ConversationList;
