import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  KeyRound,
  Lock,
  MessageCircle,
  Search,
  Unlock,
  Users,
} from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import PersonalChatPasswordModal from "../chat/PersonalChatPasswordModal";

export default function LockVaultSidebar({
  activeChatId,
  onSelectConversation,
  onVaultLocked,
  onVaultUnlocked,
  onVaultStateChange,
}) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchQ, setSearchQ] = useState("");
  const [filterTab, setFilterTab] = useState("all"); // all | personal | groups
  const [error, setError] = useState("");
  const [pwModalMode, setPwModalMode] = useState(null); // setup | change | disable | reset | null
  const [unlockTarget, setUnlockTarget] = useState(null);

  const loadOverview = useCallback(async (q = searchQ) => {
    setLoading(true);
    setError("");
    try {
      const res = await API.get("/lock-vault/overview", {
        params: q.trim() ? { q: q.trim() } : {},
      });
      setOverview(res.data);
      onVaultStateChange?.(res.data);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load locked chats.");
    } finally {
      setLoading(false);
    }
  }, [searchQ, onVaultStateChange]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadOverview(searchQ);
    }, 100);
    return () => clearTimeout(id);
  }, [loadOverview, searchQ]);

  useEffect(() => {
    const onUpdated = () => loadOverview(searchQ);
    window.addEventListener("vaynora:lock-vault-updated", onUpdated);
    return () => window.removeEventListener("vaynora:lock-vault-updated", onUpdated);
  }, [loadOverview, searchQ]);

  const handleLockNow = async () => {
    try {
      await API.post("/lock-vault/lock-all-now");
    } catch {
      // Clear local session regardless
    }
    sessionStorage.removeItem("vaynora_personal_chat_token");
    onVaultLocked?.();
  };

  const confirmUnlockChat = async () => {
    if (!unlockTarget) return;
    const target = unlockTarget;
    setUnlockTarget(null);
    setError("");
    try {
      await API.post(`/lock-vault/conversations/${target.conversation_id}/lock`, {
        is_locked: false,
      });
      await loadOverview();
      onVaultUnlocked?.();
      window.dispatchEvent(new CustomEvent("vaynora:lock-vault-updated"));
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to unlock chat.");
    }
  };

  const isConfigured = Boolean(overview?.is_configured);
  const lockedAll = overview?.individually_locked_chats || [];
  const list =
    filterTab === "personal"
      ? lockedAll.filter((it) => it.conversation_type === "personal")
      : filterTab === "groups"
        ? lockedAll.filter((it) => it.conversation_type === "group")
        : lockedAll;

  return (
    <section className="vn-conv-panel" aria-label="Lock Vault conversations">
      <div className="vn-conv-header">
        <div>
          <p className="vn-eyebrow">LOCK VAULT</p>
          <h1>Locked Chats</h1>
        </div>

        <div className="vn-conv-actions">
          <button
            type="button"
            className="vn-btn vn-btn-secondary vn-icon-action"
            title={isConfigured ? "Change Master Password" : "Set Master Password"}
            aria-label="Master password settings"
            onClick={() => setPwModalMode(isConfigured ? "change" : "setup")}
          >
            <KeyRound size={16} />
          </button>
          {isConfigured && (
            <button
              type="button"
              className="vn-btn vn-btn-secondary vn-icon-action"
              title="Lock Vault Now"
              aria-label="Lock Vault now"
              onClick={handleLockNow}
            >
              <Lock size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className="vn-search-box" style={{ margin: "10px 12px 6px" }}>
        <Search size={15} />
        <input
          type="text"
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          placeholder="Search locked chats..."
          aria-label="Search locked chats"
        />
      </div>

      {/* Simple filter tabs: All / Personal / Groups */}
      <div className="vn-tabs" role="tablist" aria-label="Locked chat filters" style={{ padding: "0 10px 6px" }}>
        {[
          { id: "all", label: `All (${lockedAll.length})` },
          { id: "personal", label: "Personal" },
          { id: "groups", label: "Groups" },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filterTab === tab.id}
            className={`vn-tab-btn ${filterTab === tab.id ? "active" : ""}`}
            onClick={() => setFilterTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: "4px 12px", fontSize: 12 }}>
          {error}
        </div>
      )}

      {/* Locked conversation list */}
      <div className="vn-conv-list">
        {loading && !overview ? (
          <p className="vn-modal-status-note" style={{ padding: 16 }}>Loading locked chats…</p>
        ) : list.length === 0 ? (
          <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)", fontSize: 12.5, display: "grid", gap: 8 }}>
            <Lock size={24} style={{ margin: "0 auto", opacity: 0.6 }} />
            <strong>No locked chats</strong>
            <span>Open any chat&apos;s three-dot menu and choose Lock Chat to move it here.</span>
          </div>
        ) : (
          list.map((item) => {
            const isActive = Number(activeChatId) === Number(item.conversation_id);
            return (
              <div
                key={item.conversation_id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectConversation?.(item.conversation_id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectConversation?.(item.conversation_id);
                  }
                }}
                className={`vn-conv-item ${isActive ? "selected" : ""}`}
                style={{ cursor: "pointer" }}
              >
                <div className="vn-avatar-wrap">
                  <Avatar name={item.name} src={item.avatar_url} size={42} />
                </div>
                <div className="vn-conv-details">
                  <div className="vn-conv-row">
                    <strong>{item.name}</strong>
                    <button
                      type="button"
                      className="vn-icon-btn"
                      title="Unlock Chat & restore"
                      aria-label={`Unlock ${item.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setUnlockTarget(item);
                      }}
                      style={{ width: 28, height: 28 }}
                    >
                      <Unlock size={14} />
                    </button>
                  </div>
                  <div className="vn-conv-row vn-conv-sub-row">
                    <p className="vn-conv-sub" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      {item.conversation_type === "group" ? <Users size={11} /> : <MessageCircle size={11} />}
                      <span>{item.conversation_type === "group" ? `${item.member_count} members` : "Personal"}</span>
                      {item.is_archived && <Archive size={11} title="Archived" />}
                    </p>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {isConfigured && (
        <div style={{ padding: "8px 12px", borderTop: "1px solid var(--border-subtle)", display: "flex", gap: 6, justifyContent: "space-between" }}>
          <Button type="button" size="sm" variant="secondary" onClick={() => setPwModalMode("change")}>
            Change Password
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setPwModalMode("disable")}>
            Disable
          </Button>
        </div>
      )}

      <PersonalChatPasswordModal
        open={Boolean(pwModalMode)}
        mode={pwModalMode || "setup"}
        onClose={() => setPwModalMode(null)}
        onSuccess={() => {
          loadOverview();
          onVaultUnlocked?.();
        }}
      />

      <ConfirmDialog
        open={Boolean(unlockTarget)}
        title={unlockTarget ? `Unlock "${unlockTarget.name}"?` : "Unlock Chat?"}
        description="This chat will return to its original list with all messages, attachments, and archive state preserved."
        confirmLabel="Unlock Chat"
        onConfirm={confirmUnlockChat}
        onCancel={() => setUnlockTarget(null)}
      />
    </section>
  );
}
