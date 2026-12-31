import { useCallback, useEffect, useState } from "react";
import {
  Camera,
  CircleDashed,
  Clock,
  Eye,
  Heart,
  ImagePlus,
  Lock,
  Shield,
  Trash2,
  Type,
} from "lucide-react";
import API from "../../api";
import { useSocket } from "../../hooks/useSocket";
import { useToast } from "../../hooks/useToast";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmptyState from "../ui/EmptyState";
import Modal from "../ui/Modal";
import CreateMomentModal from "../moments/CreateMomentModal";
import MomentViewerModal from "../moments/MomentViewerModal";
import AudiencePicker from "../moments/AudiencePicker";
import "../moments/Moments.css";

function formatRemaining(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m left`;
  if (mins > 0) return `${mins}m left`;
  return "Expiring soon";
}

function MomentMediaPreview({ moment }) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!moment?.has_media || !moment?.id) return undefined;
    let active = true;
    let createdUrl = null;
    API.get(`/moments/${moment.id}/media`, { responseType: "blob" })
      .then((res) => {
        if (!active || !res?.data) return;
        createdUrl = URL.createObjectURL(res.data);
        setBlobUrl(createdUrl);
        setLoadFailed(false);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [moment?.id, moment?.has_media]);

  if (moment.moment_type === "text") {
    return (
      <div
        className="vn-moment-card-preview"
        style={{
          background:
            moment.bg_style ||
            "linear-gradient(135deg, #4c1d95 0%, #7c3aed 55%, #0ea5e9 100%)",
          color: moment.text_color || "#ffffff",
        }}
      >
        <span className="vn-moment-card-badge">Text</span>
        <span className="vn-moment-card-text">{moment.text_content}</span>
      </div>
    );
  }

  return (
    <div className="vn-moment-card-preview">
      <span className="vn-moment-card-badge">{moment.moment_type}</span>
      {loadFailed ? (
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          Media unavailable or expired
        </span>
      ) : !blobUrl ? (
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          Decrypting preview…
        </span>
      ) : moment.moment_type === "video" ? (
        <video src={blobUrl} controls muted preload="metadata" />
      ) : (
        <img src={blobUrl} alt={moment.caption || moment.original_filename || "Moment"} />
      )}
    </div>
  );
}

export default function MomentsView({ user, contacts = [] }) {
  const { socket } = useSocket();
  const toast = useToast();
  const [myMoments, setMyMoments] = useState([]);
  const [feedGroups, setFeedGroups] = useState([]);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createModal, setCreateModal] = useState({ open: false, mode: "text" });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [privacyTarget, setPrivacyTarget] = useState(null);
  const [editPrivacyMode, setEditPrivacyMode] = useState("contacts");
  const [editTargetIds, setEditTargetIds] = useState([]);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [viewerState, setViewerState] = useState({
    open: false,
    isOwner: false,
    groupIndex: -1,
    initialIndex: 0,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [meRes, feedRes, cfgRes] = await Promise.all([
        API.get("/moments/me"),
        API.get("/moments/feed"),
        API.get("/moments/config").catch(() => ({ data: { config: null } })),
      ]);
      setMyMoments(meRes.data?.moments || []);
      setFeedGroups(feedRes.data?.groups || []);
      if (cfgRes.data?.config) setConfig(cfgRes.data.config);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load Moments.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  // Real-time Socket.IO updates for Moments
  useEffect(() => {
    if (!socket) return undefined;

    const handleCreated = () => {
      API.get("/moments/feed")
        .then((res) => setFeedGroups(res.data?.groups || []))
        .catch(() => {});
    };

    const handleDeleted = (payload) => {
      const deletedId = Number(payload?.moment_id);
      if (!deletedId) return;
      setMyMoments((prev) => prev.filter((m) => Number(m.id) !== deletedId));
      setFeedGroups((prev) =>
        prev
          .map((g) => ({
            ...g,
            moments: (g.moments || []).filter((m) => Number(m.id) !== deletedId),
          }))
          .filter((g) => g.moments.length > 0)
      );
    };

    const handleViewed = (payload) => {
      const mid = Number(payload?.moment_id);
      const count = payload?.view_count;
      if (!mid || typeof count !== "number") return;
      setMyMoments((prev) =>
        prev.map((m) => (Number(m.id) === mid ? { ...m, view_count: count } : m))
      );
    };

    const handleReacted = (payload) => {
      const mid = Number(payload?.moment_id);
      const count = payload?.reaction_count;
      if (!mid || typeof count !== "number") return;
      setMyMoments((prev) =>
        prev.map((m) =>
          Number(m.id) === mid ? { ...m, reaction_count: count } : m
        )
      );
    };

    socket.on("moment:created", handleCreated);
    socket.on("moment:deleted", handleDeleted);
    socket.on("moment:viewed", handleViewed);
    socket.on("moment:reacted", handleReacted);
    return () => {
      socket.off("moment:created", handleCreated);
      socket.off("moment:deleted", handleDeleted);
      socket.off("moment:viewed", handleViewed);
      socket.off("moment:reacted", handleReacted);
    };
  }, [socket]);

  const handleSavePrivacy = async (e) => {
    e.preventDefault();
    if (!privacyTarget) return;
    setSavingPrivacy(true);
    try {
      const res = await API.patch(`/moments/${privacyTarget.id}/privacy`, {
        privacy_mode: editPrivacyMode,
        target_user_ids: editPrivacyMode === "contacts" ? [] : editTargetIds,
      });
      const updated = res.data?.moment;
      if (updated) {
        setMyMoments((prev) =>
          prev.map((m) => (m.id === updated.id ? updated : m))
        );
      }
      toast.success("Audience privacy updated.");
      setPrivacyTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update privacy.");
    } finally {
      setSavingPrivacy(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await API.delete(`/moments/${deleteTarget.id}`);
      setMyMoments((prev) => prev.filter((m) => m.id !== deleteTarget.id));
      toast.success("Moment deleted.");
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete Moment.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <main className="vn-moments-view" aria-label="VAYNORA Moments">
      <div className="vn-moments-container">
        <header className="vn-moments-hero">
          <div>
            <p className="vn-eyebrow">VAYNORA MOMENTS</p>
            <h1>Stories & Status</h1>
            <p className="vn-view-subtitle">
              Share encrypted 24-hour text, photo, and video updates with your contacts.
            </p>
          </div>
          <div className="vn-moments-actions">
            <Button
              size="sm"
              onClick={() => setCreateModal({ open: true, mode: "text" })}
            >
              <Type size={15} /> Text Status
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setCreateModal({ open: true, mode: "media" })}
            >
              <ImagePlus size={15} /> Photo / Video
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setCreateModal({ open: true, mode: "media" })}
              title="Open media & camera capture"
            >
              <Camera size={15} /> Camera
            </Button>
          </div>
        </header>

        {error && (
          <div role="alert" className="vn-auth-alert vn-auth-alert--error">
            {error}
          </div>
        )}

        <section className="vn-card" style={{ padding: 18, display: "grid", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
                My Status ({myMoments.length})
              </h2>
              <small style={{ color: "var(--text-muted)" }}>
                Signed in as {user?.full_name || "You"} · Expires automatically after 24 hours
              </small>
            </div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                color: "var(--accent-cyan, #22d3ee)",
              }}
            >
              <Lock size={13} /> AES-256-GCM Encrypted
            </span>
          </div>

          {loading ? (
            <p className="vn-modal-status-note">Loading your Moments…</p>
          ) : myMoments.length === 0 ? (
            <EmptyState
              icon={CircleDashed}
              title="No active status updates"
              description="Post a text, photo, or video Moment to share with your contacts for 24 hours."
              action={
                <Button
                  size="sm"
                  onClick={() => setCreateModal({ open: true, mode: "text" })}
                >
                  Create Your First Moment
                </Button>
              }
            />
          ) : (
            <div className="vn-moments-grid">
              {myMoments.map((m, idx) => (
                <article
                  key={m.id}
                  className="vn-moment-card"
                  style={{ cursor: "pointer" }}
                  onClick={() =>
                    setViewerState({
                      open: true,
                      isOwner: true,
                      groupIndex: -1,
                      initialIndex: idx,
                    })
                  }
                >
                  <MomentMediaPreview moment={m} />
                  <div className="vn-moment-card-body">
                    {m.caption && (
                      <p className="vn-moment-card-caption">{m.caption}</p>
                    )}
                    <div className="vn-moment-card-meta">
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <Clock size={12} /> {formatRemaining(m.remaining_seconds)}
                      </span>
                      <span style={{ textTransform: "capitalize" }}>{m.privacy_mode}</span>
                    </div>
                    {m.reaction_summary && Object.keys(m.reaction_summary).length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {Object.entries(m.reaction_summary).map(([emoji, count]) => (
                          <span
                            key={emoji}
                            style={{
                              fontSize: 11,
                              padding: "2px 6px",
                              borderRadius: 999,
                              background: "rgba(139, 92, 246, 0.14)",
                            }}
                          >
                            {emoji} {count}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="vn-moment-card-meta">
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <Eye size={12} /> {m.view_count || 0}
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <Heart size={12} /> {m.reaction_count || 0}
                        </span>
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <button
                          type="button"
                          className="vn-icon-btn"
                          aria-label="Edit privacy"
                          title="Edit audience privacy"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPrivacyTarget(m);
                            setEditPrivacyMode(m.privacy_mode || "contacts");
                            setEditTargetIds(m.privacy_user_ids || []);
                          }}
                        >
                          <Shield size={14} />
                        </button>
                        <button
                          type="button"
                          className="vn-icon-btn"
                          aria-label="Delete moment"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(m);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="vn-card" style={{ padding: 18, display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
              Recent Updates ({feedGroups.length})
            </h2>
            <Button size="sm" variant="secondary" onClick={loadData}>
              Refresh
            </Button>
          </div>
          {loading ? (
            <p className="vn-modal-status-note">Loading contacts’ stories…</p>
          ) : feedGroups.length === 0 ? (
            <p className="vn-view-subtitle" style={{ margin: 0 }}>
              No active Moments from your contacts right now.
            </p>
          ) : (
            <div className="vn-story-strip" role="list" aria-label="Contacts stories">
              {feedGroups.map((grp, gIdx) => (
                <button
                  key={grp.user.id}
                  type="button"
                  role="listitem"
                  className="vn-story-ring-btn"
                  onClick={() =>
                    setViewerState({
                      open: true,
                      isOwner: false,
                      groupIndex: gIdx,
                      initialIndex: 0,
                    })
                  }
                >
                  <span className={`vn-story-ring ${grp.has_unviewed ? "" : "seen"}`}>
                    <span className="vn-story-ring-inner">
                      <Avatar
                        name={grp.user.full_name}
                        src={grp.user.profile_picture}
                        size={54}
                      />
                    </span>
                  </span>
                  <span className="vn-story-ring-label">{grp.user.full_name}</span>
                  <small style={{ fontSize: 10, color: "var(--text-muted)" }}>
                    {grp.moments.length} {grp.moments.length === 1 ? "story" : "stories"}
                  </small>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <MomentViewerModal
        key={
          viewerState.open
            ? `${viewerState.isOwner ? "me" : viewerState.groupIndex}-${viewerState.initialIndex}`
            : "closed"
        }
        open={viewerState.open}
        isOwner={viewerState.isOwner}
        owner={
          viewerState.isOwner
            ? user
            : feedGroups[viewerState.groupIndex]?.user || null
        }
        moments={
          viewerState.isOwner
            ? myMoments
            : feedGroups[viewerState.groupIndex]?.moments || []
        }
        initialIndex={viewerState.initialIndex}
        onClose={() =>
          setViewerState({ open: false, isOwner: false, groupIndex: -1, initialIndex: 0 })
        }
        onViewed={(momentId, ownerId) => {
          setFeedGroups((prev) =>
            prev.map((g) => {
              if (Number(g.user.id) !== Number(ownerId)) return g;
              const nextMoments = g.moments.map((m) =>
                Number(m.id) === Number(momentId) ? { ...m, viewed_by_me: true } : m
              );
              return {
                ...g,
                moments: nextMoments,
                has_unviewed: nextMoments.some((m) => !m.viewed_by_me),
              };
            })
          );
        }}
        onReacted={(momentId, emoji) => {
          setFeedGroups((prev) =>
            prev.map((g) => ({
              ...g,
              moments: g.moments.map((m) =>
                Number(m.id) === Number(momentId) ? { ...m, my_reaction: emoji } : m
              ),
            }))
          );
        }}
        onNextGroup={
          !viewerState.isOwner && viewerState.groupIndex < feedGroups.length - 1
            ? () =>
                setViewerState((prev) => ({
                  ...prev,
                  groupIndex: prev.groupIndex + 1,
                  initialIndex: 0,
                }))
            : undefined
        }
        onPrevGroup={
          !viewerState.isOwner && viewerState.groupIndex > 0
            ? () =>
                setViewerState((prev) => ({
                  ...prev,
                  groupIndex: prev.groupIndex - 1,
                  initialIndex: 0,
                }))
            : undefined
        }
      />

      <CreateMomentModal
        key={`create-${createModal.open ? createModal.mode : "closed"}`}
        open={createModal.open}
        initialMode={createModal.mode}
        momentsConfig={config}
        contacts={contacts}
        onClose={() => setCreateModal((prev) => ({ ...prev, open: false }))}
        onCreated={(created) => {
          if (created) {
            setMyMoments((prev) => [created, ...prev]);
            toast.success("Moment published!");
          }
        }}
      />

      <Modal
        open={Boolean(privacyTarget)}
        onClose={() => !savingPrivacy && setPrivacyTarget(null)}
        title="Edit Moment Privacy"
        size="sm"
      >
        <form onSubmit={handleSavePrivacy} style={{ display: "grid", gap: 12 }}>
          <div className="vn-auth-field">
            <label htmlFor="edit-moment-privacy">Who can see this Moment?</label>
            <select
              id="edit-moment-privacy"
              value={editPrivacyMode}
              onChange={(e) => setEditPrivacyMode(e.target.value)}
              className="vn-auth-input"
            >
              <option value="contacts">My Contacts</option>
              <option value="except">Contacts Except...</option>
              <option value="only">Only Share With...</option>
            </select>
          </div>
          {editPrivacyMode !== "contacts" && (
            <AudiencePicker
              contacts={contacts}
              selectedIds={editTargetIds}
              onChange={setEditTargetIds}
              mode={editPrivacyMode}
            />
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={savingPrivacy}
              onClick={() => setPrivacyTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={savingPrivacy}>
              {savingPrivacy ? "Saving..." : "Save Privacy"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Moment?"
        message="This status update and its encrypted media will be permanently removed."
        confirmLabel={deleting ? "Deleting..." : "Delete"}
        variant="danger"
        onCancel={() => !deleting && setDeleteTarget(null)}
        onConfirm={handleDeleteConfirm}
      />
    </main>
  );
}
