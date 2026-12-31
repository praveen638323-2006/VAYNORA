import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Lock,
  MessageCircle,
  Search,
  Shield,
  ShieldCheck,
  Unlock,
  Users,
} from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import PersonalChatLockScreen from "../chat/PersonalChatLockScreen";
import PersonalChatPasswordModal from "../chat/PersonalChatPasswordModal";

export default function LockVaultPanel({ onOpenChat }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchQ, setSearchQ] = useState("");
  const [section, setSection] = useState("all_locked"); // all_locked | personal | groups | archived
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [pwModalMode, setPwModalMode] = useState(null);
  const [confirmGlobalOff, setConfirmGlobalOff] = useState(false);

  const loadOverview = useCallback(async (queryText = searchQ) => {
    setLoading(true);
    setError("");
    try {
      const res = await API.get("/lock-vault/overview", {
        params: queryText.trim() ? { q: queryText.trim() } : {},
      });
      setData(res.data);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load Lock Vault.");
    } finally {
      setLoading(false);
    }
  }, [searchQ]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadOverview(searchQ);
    }, 120);
    return () => clearTimeout(id);
  }, [loadOverview, searchQ]);

  const handleToggleGlobal = async (enabled) => {
    if (!data?.is_configured) {
      setPwModalMode("setup");
      return;
    }
    setError("");
    setNotice("");
    try {
      const res = await API.post("/lock-vault/global-lock", { enabled });
      setNotice(res.data?.message || "Global Lock updated.");
      await loadOverview();
    } catch (err) {
      setError(err?.response?.data?.message || "Unable to update Global Lock.");
    }
  };

  const handleLockAllNow = async () => {
    setError("");
    setNotice("");
    try {
      await API.post("/lock-vault/lock-all-now");
      sessionStorage.removeItem("vaynora_personal_chat_token");
      setNotice("Lock Vault locked immediately.");
      await loadOverview();
    } catch (err) {
      setError(err?.response?.data?.message || "Unable to lock vault.");
    }
  };

  const handleToggleItemLock = async (item, nextLocked) => {
    if (!data?.is_configured) {
      setPwModalMode("setup");
      return;
    }
    setBusyId(item.conversation_id);
    setError("");
    setNotice("");
    try {
      const res = await API.post(`/lock-vault/conversations/${item.conversation_id}/lock`, {
        is_locked: nextLocked,
      });
      setNotice(res.data?.message || "Updated lock status.");
      await loadOverview();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update conversation lock.");
    } finally {
      setBusyId(null);
    }
  };

  const isConfigured = Boolean(data?.is_configured);
  const isLocked = Boolean(isConfigured && !data?.is_unlocked);
  const globalOn = Boolean(data?.global_lock_enabled);

  const sectionItems = (() => {
    if (!data) return [];
    if (section === "personal") return data.personal_chats || [];
    if (section === "groups") return data.group_chats || [];
    if (section === "archived") return data.archived_chats || [];
    return data.individually_locked_chats || [];
  })();

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Unified Lock Vault Summary & Controls */}
      <div
        className="vn-card"
        style={{
          padding: 16,
          display: "grid",
          gap: 12,
          border: "1px solid var(--border-subtle)",
          borderRadius: 14,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, background: "rgba(139,92,246,0.16)", display: "grid", placeItems: "center" }}>
              <ShieldCheck size={20} color="var(--brand-soft)" />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Unified Lock Vault</h3>
              <small style={{ color: "var(--text-muted)", fontSize: 12 }}>
                {isConfigured
                  ? globalOn
                    ? "Global Lock ON — All Personal, Group & Archived chats are protected."
                    : `${data?.individually_locked_count || 0} individually locked chat(s). Global Lock is OFF.`
                  : "Set one Lock Vault password to protect all chats or individual conversations."}
              </small>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {!isConfigured ? (
              <Button type="button" size="sm" onClick={() => setPwModalMode("setup")}>
                <Lock size={14} /> Set Vault Password
              </Button>
            ) : (
              <>
                {!isLocked && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant={globalOn ? "danger" : "primary"}
                      onClick={() => (globalOn ? setConfirmGlobalOff(true) : handleToggleGlobal(true))}
                    >
                      <Shield size={14} /> {globalOn ? "Disable Global Lock" : "Enable Global Lock"}
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setPwModalMode("change")}>
                      Change Password
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setPwModalMode("disable")}>
                      Disable Password
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={handleLockAllNow}>
                      <Lock size={14} /> Lock All Now
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)" }}>
          <span>Personal: <strong>{data?.personal_chats?.length ?? "Locked"}</strong></span>
          <span>Groups: <strong>{data?.group_chats?.length ?? "Locked"}</strong></span>
          <span>Archived: <strong>{data?.archived_count ?? 0}</strong></span>
          <span>Individually Locked: <strong>{data?.individually_locked_count ?? 0}</strong></span>
        </div>
      </div>

      {error && <div role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0 }}>{error}</div>}
      {notice && <div role="status" className="vn-auth-alert vn-auth-alert--success" style={{ margin: 0 }}>{notice}</div>}

      {isLocked ? (
        <PersonalChatLockScreen
          onUnlocked={() => loadOverview()}
          onForgotPassword={() => setPwModalMode("reset")}
        />
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {[
                { id: "all_locked", label: `Individually Locked (${data?.individually_locked_chats?.length || 0})`, icon: Lock },
                { id: "personal", label: `Personal Chats (${data?.personal_chats?.length || 0})`, icon: MessageCircle },
                { id: "groups", label: `Group Chats (${data?.group_chats?.length || 0})`, icon: Users },
                { id: "archived", label: `Archived (${data?.archived_chats?.length || 0})`, icon: Archive },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`vn-btn vn-btn-sm ${section === t.id ? "vn-btn-primary" : "vn-btn-secondary"}`}
                    onClick={() => setSection(t.id)}
                  >
                    <Icon size={13} /> {t.label}
                  </button>
                );
              })}
            </div>

            <div style={{ position: "relative", minWidth: 200 }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
              <input
                type="text"
                className="vn-auth-input"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search in Lock Vault..."
                style={{ paddingLeft: 32, fontSize: 12.5 }}
              />
            </div>
          </div>

          <div style={{ display: "grid", gap: 8 }}>
            {loading && !data ? (
              <p className="vn-modal-status-note">Loading Lock Vault…</p>
            ) : sectionItems.length === 0 ? (
              <p className="vn-modal-status-note">
                {section === "all_locked"
                  ? "No individually locked chats yet. Select Personal Chats, Group Chats, or Archived to lock any conversation."
                  : "No matching conversations in this section."}
              </p>
            ) : (
              sectionItems.map((item) => (
                <div
                  key={item.conversation_id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: 10,
                    borderRadius: 12,
                    border: item.is_protected ? "1px solid var(--brand)" : "1px solid var(--border-subtle)",
                    background: "var(--bg-surface-alt)",
                  }}
                >
                  <Avatar name={item.name} src={item.avatar_url} size={38} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                      <span className="vn-ws-perm-chip" style={{ fontSize: 10, textTransform: "capitalize" }}>
                        {item.conversation_type}
                      </span>
                      {item.is_archived && (
                        <span className="vn-ws-perm-chip" style={{ fontSize: 10 }}>Archived</span>
                      )}
                      {item.is_locked && (
                        <span className="vn-ws-perm-chip" style={{ fontSize: 10, borderColor: "var(--brand)" }}>
                          <Lock size={10} /> Locked
                        </span>
                      )}
                      {globalOn && (
                        <span className="vn-ws-perm-chip" style={{ fontSize: 10 }}>Global</span>
                      )}
                    </div>
                    <small style={{ color: "var(--text-muted)", fontSize: 11 }}>
                      {item.conversation_type === "group" ? `${item.member_count} members` : "One-to-one chat"}
                    </small>
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {onOpenChat && (
                      <Button type="button" size="sm" variant="secondary" onClick={() => onOpenChat(item.conversation_id)}>
                        Open
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant={item.is_locked ? "secondary" : "primary"}
                      disabled={busyId === item.conversation_id}
                      onClick={() => handleToggleItemLock(item, !item.is_locked)}
                    >
                      {item.is_locked ? <Unlock size={13} /> : <Lock size={13} />}
                      {item.is_locked ? "Remove Lock" : "Lock Chat"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      <PersonalChatPasswordModal
        open={Boolean(pwModalMode)}
        mode={pwModalMode || "setup"}
        onClose={() => setPwModalMode(null)}
        onSuccess={() => loadOverview()}
      />

      <ConfirmDialog
        open={confirmGlobalOff}
        title="Disable Global Lock?"
        description="Unprotected chats will become accessible again. Individually locked conversations will remain protected."
        confirmLabel="Disable Global Lock"
        onConfirm={() => {
          setConfirmGlobalOff(false);
          handleToggleGlobal(false);
        }}
        onCancel={() => setConfirmGlobalOff(false)}
      />
    </div>
  );
}
