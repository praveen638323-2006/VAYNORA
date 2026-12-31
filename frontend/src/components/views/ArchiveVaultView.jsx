import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CheckSquare,
  Edit2,
  History,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Trash2,
  X,
} from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmptyState from "../ui/EmptyState";
import SecureVaultGate from "./SecureVaultGate";
import LockVaultPanel from "./LockVaultPanel";
import "./ArchiveVault.css";

function formatShortDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export default function ArchiveVaultView({ onRestored, onOpenArchivedChat }) {
  const [vaultStatus, setVaultStatus] = useState(null);
  const [vaultToken, setVaultToken] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [vaultTab, setVaultTab] = useState("locks"); // locks | archived
  const [showSecurityPanel, setShowSecurityPanel] = useState(false);
  const [autoLockInput, setAutoLockInput] = useState(5);
  const [cpCurrent, setCpCurrent] = useState("");
  const [cpNew, setCpNew] = useState("");
  const [cpConfirm, setCpConfirm] = useState("");
  const [cpLength, setCpLength] = useState(4);
  const [secBusy, setSecBusy] = useState(false);

  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // Filters
  const [searchQ, setSearchQ] = useState("");
  const [activeCategoryId, setActiveCategoryId] = useState("");
  const [dateFilter, setDateFilter] = useState("all");
  const [sortBy, setSortBy] = useState("recent");
  const [unreadOnly, setUnreadOnly] = useState(false);

  // Category CRUD
  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState("#8b5cf6");
  const [renamingCat, setRenamingCat] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteCatTarget, setDeleteCatTarget] = useState(null);

  // Restore modal & bulk management
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoringBusy, setRestoringBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [bulkConfirmRestore, setBulkConfirmRestore] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2800);
  };

  const vaultHeaders = useCallback(
    () => (vaultToken ? { "X-Vault-Token": vaultToken } : {}),
    [vaultToken]
  );

  const loadSecurityStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError("");
    try {
      const res = await API.get("/archive/security/status", { headers: vaultHeaders() });
      setVaultStatus(res.data);
      setAutoLockInput(res.data?.auto_lock_minutes || 5);
      setCpLength(res.data?.pin_length === 6 ? 6 : 4);
      if (!res.data?.is_unlocked) setVaultToken(null);
    } catch (err) {
      setStatusError(err?.response?.data?.message || "Failed to check Vault security status.");
    } finally {
      setStatusLoading(false);
    }
  }, [vaultHeaders]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadSecurityStatus();
    }, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLockVault = useCallback(async () => {
    try {
      await API.post("/archive/security/lock", {}, { headers: vaultHeaders() });
    } catch {
      // Lock client immediately even if server call fails
    }
    setVaultToken(null);
    setVaultStatus((prev) => (prev ? { ...prev, is_unlocked: false } : prev));
    setItems([]);
    setShowSecurityPanel(false);
  }, [vaultHeaders]);

  // Inactivity auto-lock timer
  useEffect(() => {
    if (!vaultToken) return undefined;
    const minutes = Math.max(1, Number(vaultStatus?.auto_lock_minutes || 5));
    let timer = setTimeout(() => handleLockVault(), minutes * 60 * 1000);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => handleLockVault(), minutes * 60 * 1000);
    };
    ["pointerdown", "keydown", "touchstart"].forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    return () => {
      clearTimeout(timer);
      ["pointerdown", "keydown", "touchstart"].forEach((ev) => window.removeEventListener(ev, bump));
    };
  }, [vaultToken, vaultStatus?.auto_lock_minutes, handleLockVault]);

  const loadAll = useCallback(async () => {
    if (!vaultToken) return;
    setLoading(true);
    setError("");
    setLoadFailed(false);
    try {
      const headers = { "X-Vault-Token": vaultToken };
      const params = { date_filter: dateFilter, sort: sortBy };
      if (searchQ.trim()) params.q = searchQ.trim();
      if (activeCategoryId) params.category_id = activeCategoryId;
      if (unreadOnly) params.unread_only = "1";

      const [listRes, catRes, statsRes, histRes] = await Promise.all([
        API.get("/archive/", { params, headers }),
        API.get("/archive/categories", { headers }),
        API.get("/archive/analytics", { headers }),
        API.get("/archive/history", { headers }),
      ]);
      setItems(listRes.data?.conversations || []);
      setCategories(catRes.data?.categories || []);
      setAnalytics(statsRes.data?.analytics || null);
      setHistory(histRes.data?.events || []);
      setHasLoaded(true);
    } catch (err) {
      if (err?.response?.status === 423) {
        setVaultToken(null);
        setVaultStatus((prev) => ({
          ...(prev || {}),
          is_configured: !err?.response?.data?.setup_required,
          is_unlocked: false,
        }));
        return;
      }
      setLoadFailed(true);
      const status = err?.response?.status;
      const serverMsg = err?.response?.data?.message;
      setError(
        serverMsg
          ? `${serverMsg}${status ? ` (HTTP ${status})` : ""}`
          : `Failed to load Archive Vault${status ? ` (HTTP ${status})` : ""}. Please try again.`
      );
    } finally {
      setLoading(false);
    }
  }, [vaultToken, dateFilter, sortBy, searchQ, activeCategoryId, unreadOnly]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadAll();
    }, 0);
    return () => clearTimeout(id);
  }, [loadAll]);

  const handleCreateCategory = async (e) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await API.post("/archive/categories", { name: newCatName.trim(), color: newCatColor }, { headers: vaultHeaders() });
      setNewCatName("");
      setShowNewCat(false);
      flash("Category created.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create category.");
    }
  };

  const handleRenameCategory = async (e) => {
    e.preventDefault();
    if (!renamingCat || !renameValue.trim()) return;
    try {
      await API.patch(`/archive/categories/${renamingCat.id}`, { name: renameValue.trim() }, { headers: vaultHeaders() });
      setRenamingCat(null);
      setRenameValue("");
      flash("Category renamed.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to rename category.");
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deleteCatTarget) return;
    try {
      await API.delete(`/archive/categories/${deleteCatTarget.id}`, { headers: vaultHeaders() });
      if (String(activeCategoryId) === String(deleteCatTarget.id)) setActiveCategoryId("");
      setDeleteCatTarget(null);
      flash("Custom category removed safely.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete category.");
    }
  };

  const handleAssignCategory = async (conversationId, categoryId) => {
    try {
      await API.patch(`/archive/conversations/${conversationId}/category`, {
        category_id: categoryId ? Number(categoryId) : null,
      }, { headers: vaultHeaders() });
      flash("Category updated.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to assign category.");
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget || restoringBusy) return;
    setRestoringBusy(true);
    try {
      await API.post(`/conversations/${restoreTarget.conversation_id}/unarchive`);
      setRestoreTarget(null);
      setSelectedIds((prev) => prev.filter((id) => id !== restoreTarget.conversation_id));
      flash("Conversation restored to your inbox.");
      onRestored?.();
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Unable to restore conversation.");
    } finally {
      setRestoringBusy(false);
    }
  };

  const toggleSelect = (convId) => {
    setSelectedIds((prev) =>
      prev.includes(convId) ? prev.filter((id) => id !== convId) : [...prev, convId]
    );
  };

  const handleBulkCategory = async () => {
    if (!selectedIds.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      await API.post("/archive/bulk", {
        action: "assign_category",
        conversation_ids: selectedIds,
        category_id: bulkCategoryId ? Number(bulkCategoryId) : null,
      }, { headers: vaultHeaders() });
      setSelectedIds([]);
      setBulkCategoryId("");
      flash("Updated categories for selected conversations.");
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Bulk category update failed.");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkRestore = async () => {
    if (!selectedIds.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      await API.post("/archive/bulk", {
        action: "restore",
        conversation_ids: selectedIds,
      }, { headers: vaultHeaders() });
      setBulkConfirmRestore(false);
      setSelectedIds([]);
      flash("Selected conversations restored to inbox.");
      onRestored?.();
      loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || "Bulk restore failed.");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSaveAutoLock = async () => {
    setSecBusy(true);
    setError("");
    try {
      const res = await API.patch(
        "/archive/security/settings",
        { auto_lock_minutes: Number(autoLockInput) },
        { headers: vaultHeaders() }
      );
      setVaultStatus((prev) => ({ ...(prev || {}), ...res.data?.security, is_unlocked: true }));
      flash("Auto-lock timeout updated.");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update auto-lock setting.");
    } finally {
      setSecBusy(false);
    }
  };

  const handleChangePin = async (e) => {
    e.preventDefault();
    if (secBusy) return;
    if (cpNew !== cpConfirm) {
      setError("New PIN confirmation does not match.");
      return;
    }
    setSecBusy(true);
    setError("");
    try {
      const res = await API.post(
        "/archive/security/change-pin",
        {
          current_pin: cpCurrent,
          new_pin: cpNew,
          confirm_pin: cpConfirm,
          pin_length: Number(cpLength),
        },
        { headers: vaultHeaders() }
      );
      setVaultToken(res.data?.vault_token);
      setVaultStatus((prev) => ({ ...(prev || {}), ...res.data?.security, is_unlocked: true }));
      setCpCurrent("");
      setCpNew("");
      setCpConfirm("");
      flash("Vault PIN changed successfully.");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to change Vault PIN.");
    } finally {
      setSecBusy(false);
    }
  };

  if (statusLoading) {
    return (
      <main className="vn-vault-page" aria-label="Loading Secure Archive Vault">
        <div className="vn-card" role="status" style={{ maxWidth: 420, margin: "48px auto", padding: 28, textAlign: "center" }}>
          Checking Vault security status…
        </div>
      </main>
    );
  }

  if (statusError) {
    return (
      <main className="vn-vault-page" aria-label="Secure Archive Vault error">
        <div className="vn-card" role="alert" style={{ maxWidth: 440, margin: "48px auto", padding: 28, textAlign: "center", display: "grid", gap: 12, justifyItems: "center" }}>
          <strong style={{ color: "#fca5a5" }}>Unable to reach Secure Vault</strong>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>{statusError}</p>
          <Button type="button" size="sm" onClick={loadSecurityStatus}>
            <RefreshCw size={14} /> Retry
          </Button>
        </div>
      </main>
    );
  }

  if (!vaultToken) {
    return (
      <SecureVaultGate
        status={vaultStatus}
        onUnlocked={({ token, autoLockMinutes, pinLength }) => {
          setVaultToken(token);
          setVaultStatus((prev) => ({
            ...(prev || {}),
            is_configured: true,
            is_unlocked: true,
            auto_lock_minutes: autoLockMinutes,
            pin_length: pinLength,
          }));
          setAutoLockInput(autoLockMinutes);
          setCpLength(pinLength);
        }}
      />
    );
  }

  return (
    <main className="vn-vault-page" aria-label="Smart Archive Vault">
      <div className="vn-vault-shell">
        <header className="vn-vault-hero">
          <div className="vn-vault-hero-id">
            <div className="vn-vault-emblem" aria-hidden="true">
              <Archive size={24} />
            </div>
            <div>
              <h1>Lock Vault</h1>
              <p>Manage Global & Individual chat locks and organize your archived conversations.</p>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`vn-btn vn-btn-sm ${vaultTab === "locks" ? "vn-btn-primary" : "vn-btn-secondary"}`}
              onClick={() => setVaultTab("locks")}
            >
              <Lock size={14} /> Lock Protection
            </button>
            <button
              type="button"
              className={`vn-btn vn-btn-sm ${vaultTab === "archived" ? "vn-btn-primary" : "vn-btn-secondary"}`}
              onClick={() => setVaultTab("archived")}
            >
              <Archive size={14} /> Archived Chats
            </button>
            <span className="vn-vault-count-pill">
              <Archive size={13} />{" "}
              {loadFailed && !hasLoaded
                ? "Unavailable"
                : loading && !hasLoaded
                  ? "Loading…"
                  : `${analytics?.total_archived ?? items.length} Archived`}
            </span>
            <Button type="button" size="sm" variant="secondary" onClick={() => setShowHistory((v) => !v)}>
              <History size={14} /> {showHistory ? "Hide History" : "History"}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setShowSecurityPanel((v) => !v)}>
              <Settings2 size={14} /> Security
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={handleLockVault}>
              <Lock size={14} /> Lock Vault
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={loading} onClick={loadAll}>
              <RefreshCw size={14} /> Refresh
            </Button>
          </div>
        </header>

        {vaultTab === "locks" && (
          <div style={{ marginBottom: 16 }}>
            <LockVaultPanel onOpenChat={(convId) => onOpenArchivedChat?.(convId)} />
          </div>
        )}

        {vaultTab === "archived" && showSecurityPanel && (
          <section className="vn-card" style={{ display: "grid", gap: 12 }}>
            <div className="vn-settings-heading">
              <Lock size={17} color="var(--brand-soft)" />
              <div>
                <h2 style={{ fontSize: 15 }}>Secure Vault Settings</h2>
                <p>Configure inactivity auto-lock and change your 4- or 6-digit PIN.</p>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Auto-lock timeout:</label>
              <select
                className="vn-auth-input"
                style={{ width: "auto" }}
                value={autoLockInput}
                onChange={(e) => setAutoLockInput(Number(e.target.value))}
              >
                <option value={1}>1 minute</option>
                <option value={5}>5 minutes</option>
                <option value={10}>10 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
              </select>
              <Button type="button" size="sm" disabled={secBusy} onClick={handleSaveAutoLock}>Save Timeout</Button>
            </div>
            <form onSubmit={handleChangePin} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select className="vn-auth-input" style={{ width: "auto" }} value={cpLength} onChange={(e) => { setCpLength(Number(e.target.value)); setCpNew(""); setCpConfirm(""); }}>
                <option value={4}>4-digit</option>
                <option value={6}>6-digit</option>
              </select>
              <input type="password" inputMode="numeric" placeholder="Current PIN" value={cpCurrent} onChange={(e) => setCpCurrent(e.target.value.replace(/\D/g, "").slice(0, 6))} className="vn-auth-input" style={{ width: 120 }} />
              <input type="password" inputMode="numeric" placeholder={`New ${cpLength}-digit`} value={cpNew} onChange={(e) => setCpNew(e.target.value.replace(/\D/g, "").slice(0, cpLength))} className="vn-auth-input" style={{ width: 130 }} />
              <input type="password" inputMode="numeric" placeholder="Confirm PIN" value={cpConfirm} onChange={(e) => setCpConfirm(e.target.value.replace(/\D/g, "").slice(0, cpLength))} className="vn-auth-input" style={{ width: 130 }} />
              <Button type="submit" size="sm" disabled={secBusy}>Change PIN</Button>
            </form>
          </section>
        )}

        {analytics && (
          <section className="vn-vault-stats" aria-label="Archive analytics">
            <div className="vn-vault-stat"><span>Total Archived</span><strong>{analytics.total_archived}</strong></div>
            <div className="vn-vault-stat"><span>Personal</span><strong>{analytics.personal}</strong></div>
            <div className="vn-vault-stat"><span>Business</span><strong>{analytics.business}</strong></div>
            <div className="vn-vault-stat"><span>Important</span><strong>{analytics.important}</strong></div>
            <div className="vn-vault-stat"><span>Last 7 Days</span><strong>{analytics.recently_archived}</strong></div>
            <div className="vn-vault-stat"><span>Unread</span><strong>{analytics.unread_archived}</strong></div>
          </section>
        )}

        <section className="vn-card" style={{ display: "grid", gap: 12 }}>
          <div className="vn-vault-categories" role="tablist" aria-label="Archive categories">
            <button
              type="button"
              className={`vn-vault-cat-chip${activeCategoryId === "" ? " active" : ""}`}
              onClick={() => setActiveCategoryId("")}
            >
              All ({loadFailed && !hasLoaded ? "—" : analytics?.total_archived ?? items.length})
            </button>
            <button
              type="button"
              className={`vn-vault-cat-chip${activeCategoryId === "uncategorized" ? " active" : ""}`}
              onClick={() => setActiveCategoryId("uncategorized")}
            >
              Uncategorized
            </button>
            {categories.map((cat) => (
              <span key={cat.id} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <button
                  type="button"
                  className={`vn-vault-cat-chip${String(activeCategoryId) === String(cat.id) ? " active" : ""}`}
                  onClick={() => setActiveCategoryId(String(cat.id))}
                >
                  <span className="vn-vault-cat-dot" style={{ background: cat.color || "#8b5cf6" }} />
                  {cat.name} ({cat.conversation_count ?? 0})
                </button>
                {!cat.is_default && (
                  <>
                    <button
                      type="button"
                      className="vn-icon-btn"
                      aria-label={`Rename ${cat.name}`}
                      onClick={() => {
                        setRenamingCat(cat);
                        setRenameValue(cat.name);
                      }}
                    >
                      <Edit2 size={12} />
                    </button>
                    <button
                      type="button"
                      className="vn-icon-btn"
                      aria-label={`Delete ${cat.name}`}
                      onClick={() => setDeleteCatTarget(cat)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
              </span>
            ))}
            <button
              type="button"
              className="vn-vault-cat-chip"
              onClick={() => setShowNewCat((v) => !v)}
            >
              <Plus size={13} /> New Category
            </button>
          </div>

          {showNewCat && (
            <form onSubmit={handleCreateCategory} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                type="text"
                maxLength={60}
                placeholder="Custom category name..."
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                className="vn-auth-input"
                style={{ flex: "1 1 200px" }}
              />
              <input
                type="color"
                value={newCatColor}
                onChange={(e) => setNewCatColor(e.target.value)}
                aria-label="Category color"
                style={{ width: 38, height: 36, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "transparent", cursor: "pointer" }}
              />
              <Button type="submit" size="sm" disabled={!newCatName.trim()}>Create</Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setShowNewCat(false)}>Cancel</Button>
            </form>
          )}

          {renamingCat && (
            <form onSubmit={handleRenameCategory} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                type="text"
                maxLength={60}
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="vn-auth-input"
                style={{ flex: "1 1 200px" }}
              />
              <Button type="submit" size="sm" disabled={!renameValue.trim()}>Save Name</Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setRenamingCat(null)}>Cancel</Button>
            </form>
          )}

          <div className="vn-vault-controls">
            <div style={{ position: "relative" }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
              <input
                type="text"
                placeholder="Search contact or message..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                className="vn-auth-input"
                style={{ paddingLeft: 30, width: "100%" }}
              />
            </div>
            <select className="vn-auth-input" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)}>
              <option value="all">All Dates</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
            <select className="vn-auth-input" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="recent">Recently Archived</option>
              <option value="oldest">Oldest Archived</option>
              <option value="last_interaction">Last Interaction</option>
              <option value="name">Name (A–Z)</option>
            </select>
            <label className="vn-auth-checkbox" style={{ fontSize: 12.5 }}>
              <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
              <span>Unread only</span>
            </label>
            {items.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setSelectedIds(selectedIds.length === items.length ? [] : items.map((i) => i.conversation_id))
                }
              >
                {selectedIds.length === items.length ? "Deselect All" : "Select All"}
              </Button>
            )}
          </div>

          {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
          {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 12.5 }}>{toast}</p>}
        </section>

        {selectedIds.length > 0 && (
          <div className="vn-vault-bulk-bar" role="region" aria-label="Bulk archive actions">
            <strong>{selectedIds.length} conversation(s) selected</strong>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                className="vn-auth-input"
                style={{ width: "auto" }}
                value={bulkCategoryId}
                onChange={(e) => setBulkCategoryId(e.target.value)}
              >
                <option value="">Assign category…</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
              <Button type="button" size="sm" variant="secondary" disabled={bulkBusy || !bulkCategoryId} onClick={handleBulkCategory}>
                Apply Category
              </Button>
              <Button type="button" size="sm" disabled={bulkBusy} onClick={() => setBulkConfirmRestore(true)}>
                <ArchiveRestore size={14} /> Restore Selected
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setSelectedIds([])}>
                Clear
              </Button>
            </div>
          </div>
        )}

        {showHistory && (
          <section className="vn-card" style={{ display: "grid", gap: 10 }}>
            <div className="vn-settings-heading">
              <History size={17} color="var(--accent-cyan)" />
              <div>
                <h2 style={{ fontSize: 15 }}>Archive Activity History</h2>
                <p>Recorded events for your archived conversations.</p>
              </div>
            </div>
            {history.length === 0 ? (
              <p className="vn-modal-status-note">No archive history recorded yet.</p>
            ) : (
              <div className="vn-vault-history-list">
                {history.map((ev) => (
                  <div key={ev.id} className="vn-vault-history-row">
                    <span>
                      <strong style={{ textTransform: "capitalize" }}>{ev.action.replaceAll("_", " ")}</strong>
                      {ev.details ? ` — ${ev.details}` : ""}
                    </span>
                    <small style={{ color: "var(--text-muted)", flexShrink: 0 }}>
                      {new Date(ev.created_at).toLocaleString()}
                    </small>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {loading ? (
          <div className="vn-card" role="status" style={{ padding: 28, textAlign: "center", color: "var(--text-secondary)" }}>
            Loading Archive Vault…
          </div>
        ) : loadFailed ? (
          <div className="vn-card" role="alert" style={{ padding: 28, textAlign: "center", display: "grid", gap: 12, justifyItems: "center" }}>
            <strong style={{ color: "#fca5a5", fontSize: 15 }}>Unable to load Archive Vault data</strong>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", maxWidth: 460 }}>
              {error || "The archive API could not be reached. No archive data has been lost."}
            </p>
            <Button type="button" size="sm" onClick={loadAll}>
              <RefreshCw size={14} /> Retry
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={Archive}
            title="Your Archive Vault is empty"
            description="Conversations you archive from Chat Settings or the chat options menu will appear here neatly organized."
          />
        ) : (
          <section className="vn-vault-grid" aria-label="Archived conversations">
            {items.map((item) => {
              const checked = selectedIds.includes(item.conversation_id);
              return (
                <article key={item.conversation_id} className={`vn-vault-card${checked ? " selected" : ""}`}>
                  <div className="vn-vault-card-head">
                    <div className="vn-vault-card-identity">
                      <button
                        type="button"
                        onClick={() => toggleSelect(item.conversation_id)}
                        aria-label={checked ? `Deselect ${item.name}` : `Select ${item.name}`}
                        style={{ border: 0, background: "transparent", color: checked ? "var(--brand-soft)" : "var(--text-muted)", cursor: "pointer", padding: 0 }}
                      >
                        {checked ? <CheckSquare size={18} /> : <Square size={18} />}
                      </button>
                      <Avatar name={item.name} src={item.profile_picture} size={42} />
                      <div style={{ minWidth: 0 }}>
                        <strong>{item.name}</strong>
                        <small style={{ color: "var(--text-muted)", fontSize: 11, textTransform: "capitalize" }}>
                          {item.conversation_type}
                        </small>
                      </div>
                    </div>
                    {item.unread_count > 0 && (
                      <span className="vn-unread-badge">{item.unread_count}</span>
                    )}
                  </div>

                  <p className="vn-vault-card-preview">
                    {item.last_message?.content || "No messages yet."}
                  </p>

                  <div className="vn-vault-card-meta">
                    <span>Last chat: {formatShortDate(item.last_interaction_at)}</span>
                    <span>·</span>
                    <span>Archived: {formatShortDate(item.archived_at)}</span>
                  </div>

                  <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                    <select
                      aria-label={`Category for ${item.name}`}
                      className="vn-auth-input"
                      style={{ flex: "1 1 130px", padding: "5px 8px", fontSize: 12 }}
                      value={item.category_id || ""}
                      onChange={(e) => handleAssignCategory(item.conversation_id, e.target.value)}
                    >
                      <option value="">Uncategorized</option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>{cat.name}</option>
                      ))}
                    </select>
                    {onOpenArchivedChat && (
                      <Button type="button" size="sm" variant="secondary" onClick={() => onOpenArchivedChat(item)}>
                        <MessageSquare size={13} /> Open
                      </Button>
                    )}
                    <Button type="button" size="sm" onClick={() => setRestoreTarget(item)}>
                      <ArchiveRestore size={13} /> Restore
                    </Button>
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>

      {restoreTarget && (
        <div
          className="vn-comm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Restore conversation confirmation"
          onClick={() => !restoringBusy && setRestoreTarget(null)}
        >
          <div className="vn-card" style={{ width: "min(440px, 100%)", display: "grid", gap: 12 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Restore Conversation</h3>
              <button type="button" className="vn-icon-btn" onClick={() => !restoringBusy && setRestoreTarget(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Avatar name={restoreTarget.name} src={restoreTarget.profile_picture} size={44} />
              <div>
                <strong style={{ display: "block" }}>{restoreTarget.name}</strong>
                <small style={{ color: "var(--text-secondary)" }}>
                  Category: {restoreTarget.category?.name || "Uncategorized"} · Archived {formatShortDate(restoreTarget.archived_at)}
                </small>
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
              Last message: “{restoreTarget.last_message?.content || "No messages yet."}”
            </p>
            <small style={{ color: "var(--text-muted)" }}>
              All messages, attachments, and unread counts ({restoreTarget.unread_count}) will be preserved when restored to your inbox.
            </small>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" size="sm" variant="secondary" disabled={restoringBusy} onClick={() => setRestoreTarget(null)}>
                Cancel
              </Button>
              <Button type="button" size="sm" disabled={restoringBusy} onClick={handleConfirmRestore}>
                <ArchiveRestore size={14} /> {restoringBusy ? "Restoring…" : "Confirm Restore"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {deleteCatTarget && (
        <ConfirmDialog
          open={Boolean(deleteCatTarget)}
          title="Delete Custom Category"
          message={`Remove "${deleteCatTarget.name}"? Conversations in this category will remain archived and become Uncategorized.`}
          confirmLabel="Delete Category"
          onConfirm={handleConfirmDeleteCategory}
          onCancel={() => setDeleteCatTarget(null)}
        />
      )}

      {bulkConfirmRestore && (
        <ConfirmDialog
          open={bulkConfirmRestore}
          title="Bulk Restore Conversations"
          message={`Restore ${selectedIds.length} conversation(s) to your main inbox? All messages, attachments, and unread counts will be preserved.`}
          confirmLabel={bulkBusy ? "Restoring…" : "Restore All"}
          onConfirm={handleBulkRestore}
          onCancel={() => !bulkBusy && setBulkConfirmRestore(false)}
        />
      )}
    </main>
  );
}
