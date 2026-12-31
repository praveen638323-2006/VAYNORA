import { useEffect, useRef, useState } from "react";
import { Music, Pause, Play } from "lucide-react";
import {
  DEFAULT_DESIGN,
  buildBackgroundStyle,
  buildTextEffectStyle,
  clampStickerCoord,
  resolveFontStack,
} from "../../utils/momentStudioPresets";

// Global custom event so only one song sticker preview plays at a time
const STOP_OTHERS_EVENT = "vaynora:stop-moment-audio";

export default function MomentStudioCanvas({
  mode = "text",
  text = "",
  mediaUrl = null,
  isVideo = false,
  design = DEFAULT_DESIGN,
  music = null,
  editable = false,
  selectedStickerId = null,
  onSelectSticker,
  onMoveSticker,
  minHeight = 260,
}) {
  const containerRef = useRef(null);
  const draggingIdRef = useRef(null);
  const audioRef = useRef(null);
  const instanceIdRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [audioError, setAudioError] = useState("");

  const previewUrl = music?.preview_reference || music?.preview_url || null;
  const segStart = Number.isFinite(Number(music?.segment_start))
    ? Math.max(0, Number(music.segment_start))
    : 0;
  const segEnd = Number.isFinite(Number(music?.segment_end)) && Number(music.segment_end) > segStart
    ? Number(music.segment_end)
    : segStart + 30;
  const segVolume = Number.isFinite(Number(music?.volume))
    ? Math.max(0, Math.min(1, Number(music.volume)))
    : 0.8;

  // Assign stable instance id lazily for single-player coordination
  useEffect(() => {
    if (!instanceIdRef.current) {
      instanceIdRef.current = Symbol("moment-audio");
    }
    const onStopOthers = (e) => {
      if (e.detail !== instanceIdRef.current && audioRef.current) {
        audioRef.current.pause();
        setPlaying(false);
      }
    };
    window.addEventListener(STOP_OTHERS_EVENT, onStopOthers);
    return () => {
      window.removeEventListener(STOP_OTHERS_EVENT, onStopOthers);
    };
  }, []);

  // Stop playback cleanly on music remove, replace, or unmount/Studio close
  useEffect(() => {
    const audioEl = audioRef.current;
    return () => {
      if (audioEl) {
        audioEl.pause();
        audioEl.currentTime = 0;
      }
      setPlaying(false);
      setPlayProgress(0);
    };
  }, [previewUrl, segStart, segEnd]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = segVolume;
    }
  }, [segVolume]);

  const handleTogglePlay = (e) => {
    e.stopPropagation();
    const audioEl = audioRef.current;
    if (!audioEl || !previewUrl) {
      setAudioError("Preview unavailable for this track.");
      return;
    }
    setAudioError("");
    if (playing) {
      audioEl.pause();
      setPlaying(false);
      return;
    }
    window.dispatchEvent(new CustomEvent(STOP_OTHERS_EVENT, { detail: instanceIdRef.current }));
    if (audioEl.currentTime < segStart || audioEl.currentTime >= segEnd) {
      audioEl.currentTime = segStart;
    }
    audioEl.volume = segVolume;
    audioEl
      .play()
      .then(() => setPlaying(true))
      .catch(() => {
        setPlaying(false);
        setAudioError("Playback blocked or unavailable.");
      });
  };

  const merged = { ...DEFAULT_DESIGN, ...(design || {}) };
  const bgValue = merged.bgType === "image" && merged.bgImageDataUrl
    ? `url(${merged.bgImageDataUrl}) center/cover no-repeat`
    : buildBackgroundStyle(merged);
  const effectStyle = buildTextEffectStyle(merged);
  const fontStack = resolveFontStack(merged.fontId);

  const handlePointerMove = (e) => {
    if (!editable || !draggingIdRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = clampStickerCoord(((e.clientX - rect.left) / rect.width) * 100);
    const yPct = clampStickerCoord(((e.clientY - rect.top) / rect.height) * 100);
    onMoveSticker?.(draggingIdRef.current, xPct, yPct);
  };

  return (
    <div
      ref={containerRef}
      className={`vn-studio-canvas ${merged.pattern && merged.pattern !== "none" ? `vn-pattern-${merged.pattern}` : ""} ${merged.animatedBg ? "vn-bg-animated" : ""}`}
      style={{
        minHeight,
        background: mode === "text" || !mediaUrl ? bgValue : "#09090f",
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={() => { draggingIdRef.current = null; }}
      onPointerLeave={() => { draggingIdRef.current = null; }}
    >
      {mode === "media" && mediaUrl && (
        isVideo ? (
          <video src={mediaUrl} controls className="vn-studio-media" />
        ) : (
          <img src={mediaUrl} alt="Moment preview" className="vn-studio-media" />
        )
      )}

      {(mode === "text" || text.trim()) && (
        <div
          className="vn-studio-text-layer"
          style={{
            justifyContent:
              merged.align === "left"
                ? "flex-start"
                : merged.align === "right"
                  ? "flex-end"
                  : "center",
            textAlign: merged.align || "center",
          }}
        >
          <span
            style={{
              fontFamily: fontStack,
              fontSize: `${merged.fontSize || 24}px`,
              fontWeight: merged.bold ? 700 : 400,
              fontStyle: merged.italic ? "italic" : "normal",
              textDecoration: [
                merged.underline ? "underline" : "",
                merged.strikethrough ? "line-through" : "",
              ].filter(Boolean).join(" ") || "none",
              letterSpacing: `${merged.letterSpacing || 0}px`,
              lineHeight: merged.lineHeight || 1.35,
              ...effectStyle,
              wordBreak: "break-word",
              whiteSpace: "pre-wrap",
              maxWidth: "100%",
            }}
          >
            {text.trim() || (mode === "text" ? "Your Moment preview…" : "")}
          </span>
        </div>
      )}

      {/* Draggable Stickers */}
      {(merged.stickers || []).map((st, idx) => {
        const isSelected = editable && selectedStickerId === st.id;
        return (
          <span
            key={st.id}
            role={editable ? "button" : undefined}
            tabIndex={editable ? 0 : undefined}
            onPointerDown={(e) => {
              if (!editable) return;
              e.stopPropagation();
              draggingIdRef.current = st.id;
              onSelectSticker?.(st.id);
            }}
            style={{
              position: "absolute",
              left: `${clampStickerCoord(st.x)}%`,
              top: `${clampStickerCoord(st.y)}%`,
              transform: `translate(-50%, -50%) rotate(${Number(st.rotation) || 0}deg)`,
              fontSize: `${Number(st.size) || 32}px`,
              lineHeight: 1,
              zIndex: 10 + idx,
              cursor: editable ? "grab" : "default",
              userSelect: "none",
              outline: isSelected ? "2px dashed #c4b5fd" : "none",
              outlineOffset: 4,
              borderRadius: 6,
            }}
          >
            {st.glyph}
          </span>
        );
      })}

      {/* Part 1 Fix: Play/Pause button stacked directly ABOVE the Song Sticker */}
      {music?.title && (
        <div className="vn-studio-music-stack">
          {previewUrl && (
            <audio
              ref={audioRef}
              src={previewUrl}
              preload="metadata"
              onTimeUpdate={(e) => {
                const now = e.currentTarget.currentTime;
                const span = Math.max(0.5, segEnd - segStart);
                setPlayProgress(Math.max(0, Math.min(100, ((now - segStart) / span) * 100)));
                if (now >= segEnd) {
                  e.currentTarget.pause();
                  e.currentTarget.currentTime = segStart;
                  setPlaying(false);
                  setPlayProgress(0);
                }
              }}
              onEnded={() => {
                setPlaying(false);
                setPlayProgress(0);
              }}
              onError={() => {
                setPlaying(false);
                setAudioError("Preview unavailable.");
              }}
            />
          )}

          {/* Song Sticker with center-overlaid Play/Pause button on artwork */}
          <div className="vn-studio-music-sticker">
            <div className="vn-studio-music-art-wrap">
              {music.artwork_url ? (
                <img
                  src={music.artwork_url}
                  alt={music.title}
                  className="vn-studio-music-art"
                />
              ) : (
                <div className="vn-studio-music-art vn-studio-music-art--fallback">
                  <Music size={22} />
                </div>
              )}
              <button
                type="button"
                className="vn-studio-music-play-overlay"
                onClick={handleTogglePlay}
                aria-label={playing ? "Pause selected song segment" : "Play selected song segment"}
                title={audioError || (playing ? "Pause preview" : "Play selected segment")}
              >
                {playing ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: 2 }} />}
              </button>
            </div>

            <div className="vn-studio-music-meta">
              <strong>{music.title}</strong>
              <small>{music.artist}</small>
            </div>

            {playing && (
              <div className="vn-moment-progress vn-studio-music-progress" aria-label="Playback progress">
                <div className="vn-moment-progress-bar" style={{ width: `${playProgress}%` }} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
