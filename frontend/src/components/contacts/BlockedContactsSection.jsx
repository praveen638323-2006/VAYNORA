import { useCallback, useEffect, useState } from "react";
import { Ban, Search, ShieldCheck } from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmptyState from "../ui/EmptyState";

export default function BlockedContactsSection() {
  const [blocked, setBlocked] = useState([]);
  const [searchQ, setSearchQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [unblockTarget, setUnblockTarget] = useState(null);
  const [unblocking, setUnblocking] = useState(false);

  const loadBlocked = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = searchQ.trim() ? { q: searchQ.trim() } : undefined;
      const res = await API.get("/blocks/", { params });
      setBlocked(res.data?.blocked_users || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load blocked contacts.");
    } finally {
      setLoading(false);
    }
  }, [searchQ]);

  useEffect(() => {
    const id = setTimeout(() => {
      loadBlocked();
    }, 0);
    return () => clearTimeout(id);
  }, [loadBlocked]);

  const handleConfirmUnblock = async () => {
    if (!unblockTarget || unblocking) return;
    setUnblocking(true);
    setError("");
    try {
      await API.delete(`/blocks/${unblockTarget.blocked_id}`);
      setToast(`${unblockTarget.blocked_user?.full_name || "Contact"} unblocked.`);
      setTimeout(() => setToast(""), 2500);
      setUnblockTarget(null);
      loadBlocked();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to unblock contact.");
    } finally {
      setUnblocking(false);
    }
  };

  return (
    <section className="vn-card vn-settings-section" aria-label="Blocked contacts">
      <div className="vn-settings-heading">
        <Ban size={18} color="#f87171" />
        <div>
          <h2>Blocked Contacts</h2>
          <p>Blocked users cannot send you messages, start new chats, or place calls to you.</p>
        </div>
      </div>

      <div className="vn-search-box" style={{ marginBottom: 10 }}>
        <Search size={15} aria-hidden="true" />
        <input
          type="text"
          placeholder="Search blocked contacts..."
          aria-label="Search blocked contacts"
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
        />
      </div>

      {error && <p role="alert" className="vn-inline-error" style={{ marginBottom: 8 }}>{error}</p>}
      {toast && <p role="status" style={{ color: "#6ee7b7", fontSize: 12.5, marginBottom: 8 }}>{toast}</p>}

      {loading ? (
        <p className="vn-modal-status-note">Loading blocked contacts…</p>
      ) : blocked.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No blocked contacts"
          description={searchQ.trim() ? "No blocked contacts match your search." : "Contacts you block will appear here."}
        />
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {blocked.map((entry) => {
            const person = entry.blocked_user || {};
            return (
              <div
                key={entry.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-surface-alt)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <Avatar name={person.full_name || "User"} src={person.profile_picture} size={36} />
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: "block", fontSize: 13 }}>{person.full_name || "Unknown User"}</strong>
                    <small style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>
                      {person.email || "No email"}
                    </small>
                    {person.bio && (
                      <small style={{ display: "block", color: "var(--text-muted)", fontSize: 11 }}>
                        {person.bio}
                      </small>
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setUnblockTarget(entry)}
                >
                  Unblock
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {unblockTarget && (
        <ConfirmDialog
          open={Boolean(unblockTarget)}
          title="Unblock Contact"
          message={`Unblock ${unblockTarget.blocked_user?.full_name || "this contact"}? They will be able to message and call you again.`}
          confirmLabel={unblocking ? "Unblocking…" : "Unblock"}
          onConfirm={handleConfirmUnblock}
          onCancel={() => !unblocking && setUnblockTarget(null)}
        />
      )}
    </section>
  );
}
