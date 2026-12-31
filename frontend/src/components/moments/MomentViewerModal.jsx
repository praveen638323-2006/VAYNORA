import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pause,
  Play,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import API from "../../api";
import { useToast } from "../../hooks/useToast";
import Avatar from "../ui/Avatar";
import MomentStudioCanvas from "./MomentStudioCanvas";
import { formatMessageTime } from "../../utils/chatHelpers";
import "./Moments.css";

const QUICK_EMOJIS = ["❤️", "😂", "😮", "😢", "🔥", "👏"];
const DEFAULT_DURATION_MS = 5000;

export default function MomentViewerModal({
  open,
  owner,
  moments = [],
  initialIndex = 0,
  isOwner = false,
  onClose,
  onViewed,
  onReacted,
  onNextGroup,
  onPrevGroup,
}) {
  const toast = useToast();
  const [index, setIndex] = useState(initialIndex);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [blobUrl, setBlobUrl] = useState(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewersData, setViewersData] = useState(null);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [localReaction, setLocalReaction] = useState(null);

  const videoRef = useRef(null);
  const touchStartXRef = useRef(null);
  const recordedIdsRef = useRef(new Set());

  const activeMoment = moments[index] || null;
  const activeReaction =
    localReaction && localReaction.id === activeMoment?.id
      ? localReaction.emoji
      : activeMoment?.my_reaction || null;

  const goNext = useCallback(() => {
    setProgress(0);
    setViewersOpen(false);
    if (index < moments.length - 1) {
      setIndex((i) => i + 1);
    } else if (onNextGroup) {
      onNextGroup();
    } else {
      onClose?.();
    }
  }, [index, moments.length, onNextGroup, onClose]);

  const goPrev = useCallback(() => {
    setProgress(0);
    setViewersOpen(false);
    if (index > 0) {
      setIndex((i) => i - 1);
    } else if (onPrevGroup) {
      onPrevGroup();
    }
  }, [index, onPrevGroup]);

  // Fetch encrypted media blob when active moment changes
  useEffect(() => {
    if (!open || !activeMoment?.has_media || !activeMoment?.id) {
      return undefined;
    }
    let active = true;
    let objectUrl = null;
    const t = setTimeout(() => {
      if (active) {
        setMediaLoading(true);
        setMediaError(false);
        setBlobUrl(null);
      }
    }, 0);

    API.get(`/moments/${activeMoment.id}/media`, { responseType: "blob" })
      .then((res) => {
        if (!active || !res?.data) return;
        objectUrl = URL.createObjectURL(res.data);
        setBlobUrl(objectUrl);
        setMediaLoading(false);
      })
      .catch(() => {
        if (active) {
          setMediaError(true);
          setMediaLoading(false);
        }
      });

    return () => {
      active = false;
      clearTimeout(t);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, activeMoment?.id, activeMoment?.has_media]);

  // Record view once per non-owner moment
  useEffect(() => {
    if (!open || !activeMoment?.id || isOwner) return;
    if (recordedIdsRef.current.has(activeMoment.id)) return;
    recordedIdsRef.current.add(activeMoment.id);
    API.post(`/moments/${activeMoment.id}/view`)
      .then(() => {
        onViewed?.(activeMoment.id, owner?.id);
      })
      .catch(() => {});
  }, [open, activeMoment?.id, isOwner, owner?.id, onViewed]);

  // Auto-progress timer for text/image stories
  useEffect(() => {
    if (!open || !activeMoment || paused || viewersOpen) return undefined;
    if (activeMoment.moment_type === "video") return undefined;

    const tickMs = 100;
    const step = (tickMs / DEFAULT_DURATION_MS) * 100;
    const timer = setInterval(() => {
      setProgress((prev) => {
        if (prev + step >= 100) {
          clearInterval(timer);
          setTimeout(goNext, 0);
          return 100;
        }
        return prev + step;
      });
    }, tickMs);
    return () => clearInterval(timer);
  }, [open, activeMoment, paused, viewersOpen, goNext]);

  // Play/pause video element when paused state changes
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (paused || viewersOpen) {
      vid.pause();
    } else {
      vid.play().catch(() => {});
    }
  }, [paused, viewersOpen, blobUrl]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "Escape") onClose?.();
      else if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key === " ") {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, goNext, goPrev, onClose]);

  const handleReact = async (emoji) => {
    if (!activeMoment || isOwner) return;
    try {
      const res = await API.post(`/moments/${activeMoment.id}/react`, {
        emoji,
        toggle: true,
      });
      const updated = res.data?.my_reaction || null;
      setLocalReaction({ id: activeMoment.id, emoji: updated });
      onReacted?.(activeMoment.id, updated);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to react.");
    }
  };

  const handleReplySubmit = async (e) => {
    e.preventDefault();
    if (!activeMoment || !replyText.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      await API.post(`/moments/${activeMoment.id}/reply`, {
        message: replyText.trim(),
      });
      setReplyText("");
      toast.success("Reply sent to private chat.");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send reply.");
    } finally {
      setSendingReply(false);
    }
  };

  const openViewersDrawer = async () => {
    if (!activeMoment || !isOwner) return;
    setViewersOpen(true);
    setViewersLoading(true);
    try {
      const res = await API.get(`/moments/${activeMoment.id}/viewers`);
      setViewersData(res.data);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to load viewers.");
    } finally {
      setViewersLoading(false);
    }
  };

  if (!open || !activeMoment) return null;

  return (
    <div
      className="vn-story-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Story viewer"
      onTouchStart={(e) => {
        touchStartXRef.current = e.touches?.[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const startX = touchStartXRef.current;
        const endX = e.changedTouches?.[0]?.clientX ?? null;
        touchStartXRef.current = null;
        if (startX === null || endX === null) return;
        const delta = endX - startX;
        if (delta < -50) goNext();
        else if (delta > 50) goPrev();
      }}
    >
      <div className="vn-story-stage">
        {/* Progress Bars */}
        <div className="vn-story-progress-row">
          {moments.map((m, idx) => {
            const width = idx < index ? 100 : idx === index ? progress : 0;
            return (
              <div key={m.id} className="vn-story-progress-track">
                <div
                  className="vn-story-progress-fill"
                  style={{ width: `${Math.min(100, Math.max(0, width))}%` }}
                />
              </div>
            );
          })}
        </div>

        {/* Header */}
        <header className="vn-story-header">
          <div className="vn-story-owner">
            <Avatar
              name={owner?.full_name || "User"}
              src={owner?.profile_picture}
              size={36}
            />
            <div>
              <strong>{owner?.full_name || "User"}</strong>
              <small>{formatMessageTime(activeMoment.created_at)}</small>
            </div>
          </div>

          <div className="vn-story-head-actions">
            <button
              type="button"
              className="vn-story-icon-btn"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? "Resume story" : "Pause story"}
            >
              {paused ? <Play size={18} /> : <Pause size={18} />}
            </button>
            {activeMoment.moment_type === "video" && (
              <button
                type="button"
                className="vn-story-icon-btn"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? "Unmute video" : "Mute video"}
              >
                {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
            )}
            <button
              type="button"
              className="vn-story-icon-btn"
              onClick={onClose}
              aria-label="Close viewer"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Main Content Area (hold to pause) */}
        <div
          className="vn-story-content"
          onPointerDown={() => setPaused(true)}
          onPointerUp={() => setPaused(false)}
          onPointerLeave={() => setPaused(false)}
        >
          {activeMoment.moment_type === "text" ? (
            activeMoment.design ? (
              <div style={{ width: "100%", height: "100%", display: "flex" }}>
                <MomentStudioCanvas
                  mode="text"
                  text={activeMoment.text_content || ""}
                  design={activeMoment.design}
                  music={activeMoment.music_metadata}
                  minHeight={420}
                />
              </div>
            ) : (
              <div
                className="vn-story-text-canvas"
                style={{
                  background:
                    activeMoment.bg_style ||
                    "linear-gradient(135deg, #4c1d95 0%, #7c3aed 55%, #0ea5e9 100%)",
                  color: activeMoment.text_color || "#ffffff",
                }}
              >
                {activeMoment.text_content}
              </div>
            )
          ) : mediaLoading ? (
            <p className="vn-story-status-msg">Decrypting Moment…</p>
          ) : mediaError || !blobUrl ? (
            <p className="vn-story-status-msg">Media unavailable or expired.</p>
          ) : activeMoment.moment_type === "video" ? (
            <video
              ref={videoRef}
              src={blobUrl}
              autoPlay
              playsInline
              muted={muted}
              className="vn-story-media"
              onTimeUpdate={(e) => {
                const vid = e.currentTarget;
                if (vid.duration > 0) {
                  setProgress((vid.currentTime / vid.duration) * 100);
                }
              }}
              onEnded={goNext}
            />
          ) : (
            <img
              src={blobUrl}
              alt={activeMoment.caption || "Moment"}
              className="vn-story-media"
            />
          )}

          {activeMoment.caption && (
            <div className="vn-story-caption">{activeMoment.caption}</div>
          )}

          <button
            type="button"
            className="vn-story-nav vn-story-nav--prev"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="Previous story"
          >
            <ChevronLeft size={24} />
          </button>
          <button
            type="button"
            className="vn-story-nav vn-story-nav--next"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="Next story"
          >
            <ChevronRight size={24} />
          </button>
        </div>

        {/* Footer: Owner stats vs Viewer reactions/reply */}
        <footer className="vn-story-footer">
          {isOwner ? (
            <button
              type="button"
              className="vn-story-viewers-btn"
              onClick={openViewersDrawer}
            >
              <Eye size={16} />
              <span>{activeMoment.view_count || 0} viewers</span>
            </button>
          ) : (
            <>
              <div className="vn-story-reactions" aria-label="Quick reactions">
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={`vn-story-emoji-btn ${activeReaction === emoji ? "active" : ""}`}
                    onClick={() => handleReact(emoji)}
                    aria-label={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <form className="vn-story-reply-form" onSubmit={handleReplySubmit}>
                <input
                  type="text"
                  maxLength={1000}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onFocus={() => setPaused(true)}
                  onBlur={() => setPaused(false)}
                  placeholder={`Reply privately to ${owner?.full_name || "user"}...`}
                  className="vn-story-reply-input"
                />
                <button
                  type="submit"
                  className="vn-story-send-btn"
                  disabled={!replyText.trim() || sendingReply}
                  aria-label="Send private reply"
                >
                  <Send size={16} />
                </button>
              </form>
            </>
          )}
        </footer>

        {/* Owner-only Viewer List Drawer */}
        {viewersOpen && isOwner && (
          <div className="vn-story-viewers-drawer">
            <div className="vn-story-viewers-head">
              <strong>
                Viewers ({viewersData?.view_count ?? activeMoment.view_count ?? 0})
              </strong>
              <button
                type="button"
                className="vn-icon-btn"
                onClick={() => setViewersOpen(false)}
                aria-label="Close viewers list"
              >
                <X size={16} />
              </button>
            </div>
            {viewersLoading ? (
              <p className="vn-modal-status-note">Loading viewers…</p>
            ) : !viewersData?.viewers?.length ? (
              <p className="vn-modal-status-note">No views yet.</p>
            ) : (
              <div className="vn-story-viewers-list">
                {viewersData.viewers.map((v) => (
                  <div key={v.user_id} className="vn-story-viewer-row">
                    <Avatar name={v.full_name} src={v.profile_picture} size={32} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong style={{ fontSize: 13 }}>{v.full_name}</strong>
                      <small style={{ display: "block", color: "var(--text-muted)", fontSize: 11 }}>
                        {formatMessageTime(v.viewed_at)}
                      </small>
                    </div>
                    {v.reaction_emoji && (
                      <span style={{ fontSize: 18 }}>{v.reaction_emoji}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
