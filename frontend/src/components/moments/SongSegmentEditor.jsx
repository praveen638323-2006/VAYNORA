import { useCallback, useEffect, useRef, useState } from "react";
import { Music, Pause, Play, RotateCcw, Volume2, X } from "lucide-react";
import Button from "../ui/Button";
import {
  buildMomentMusicMetadata,
  clampEndMarker,
  clampSegmentDrag,
  clampStartMarker,
  formatSegmentTime,
  parseTimestamp,
  resolvePlayableAudioInfo,
  roundTime,
  validateSegmentRange,
} from "../../utils/songSegmentHelpers";

const STOP_OTHERS_EVENT = "vaynora:stop-moment-audio";

// Deterministic decorative timeline bars (visual fallback when waveform data is unavailable)
const FALLBACK_BARS = [
  28, 46, 62, 40, 74, 88, 52, 66, 92, 58, 44, 78, 84, 50, 68, 90,
  56, 42, 72, 86, 48, 64, 80, 54, 70, 46, 60, 76, 52, 38, 62, 34,
];

export default function SongSegmentEditor({
  track,
  initialStart = 0,
  initialEnd = null,
  initialVolume = 0.8,
  embedLicenseConfirmed = false,
  onConfirm,
  onCancel,
}) {
  const audioRef = useRef(null);
  const timelineRef = useRef(null);
  const dragRef = useRef(null); // { kind: "start" | "end" | "region", originX, origStart, origEnd }
  const instanceIdRef = useRef(null);

  const [duration, setDuration] = useState(0);
  const [segStart, setSegStart] = useState(roundTime(initialStart));
  const [segEnd, setSegEnd] = useState(
    initialEnd !== null && Number.isFinite(Number(initialEnd))
      ? roundTime(initialEnd)
      : 15
  );
  const [currentTime, setCurrentTime] = useState(roundTime(initialStart));
  const [volume, setVolume] = useState(
    Number.isFinite(Number(initialVolume)) ? Number(initialVolume) : 0.8
  );
  const [playing, setPlaying] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(Boolean(track?.preview_url));
  const [audioError, setAudioError] = useState("");

  const hasPreview = Boolean(track?.preview_url);
  const validation = hasPreview
    ? validateSegmentRange(segStart, segEnd, duration || 30)
    : { valid: false, error: "No authorized preview URL is available for this track.", start: 0, end: 0, duration: 0 };

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
    }
    setPlaying(false);
  }, []);

  useEffect(() => {
    if (!instanceIdRef.current) {
      instanceIdRef.current = Symbol("song-segment-editor-audio");
    }
    const onStopOthers = (e) => {
      if (e.detail !== instanceIdRef.current && audioRef.current) {
        audioRef.current.pause();
        setPlaying(false);
      }
    };
    window.addEventListener(STOP_OTHERS_EVENT, onStopOthers);
    const audioEl = audioRef.current;
    return () => {
      window.removeEventListener(STOP_OTHERS_EVENT, onStopOthers);
      if (audioEl) {
        audioEl.pause();
        audioEl.currentTime = 0;
      }
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [volume]);

  const handlePlaySegment = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !hasPreview) return;
    setAudioError("");
    if (playing) {
      stopPlayback();
      return;
    }
    if (audio.currentTime < segStart || audio.currentTime >= segEnd) {
      audio.currentTime = segStart;
    }
    window.dispatchEvent(new CustomEvent(STOP_OTHERS_EVENT, { detail: instanceIdRef.current }));
    audio.volume = volume;
    audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => {
        setPlaying(false);
        setAudioError("Preview playback failed or was blocked by the browser.");
      });
  }, [hasPreview, playing, segStart, segEnd, volume, stopPlayback]);

  const handleReplaySegment = () => {
    const audio = audioRef.current;
    if (!audio || !hasPreview) return;
    setAudioError("");
    window.dispatchEvent(new CustomEvent(STOP_OTHERS_EVENT, { detail: instanceIdRef.current }));
    audio.currentTime = segStart;
    audio.volume = volume;
    audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => {
        setPlaying(false);
        setAudioError("Unable to replay preview segment.");
      });
  };

  const handleReset = () => {
    const maxD = duration || 30;
    const defaultEnd = roundTime(Math.min(15, maxD));
    setSegStart(0);
    setSegEnd(defaultEnd);
    setCurrentTime(0);
    if (audioRef.current) audioRef.current.currentTime = 0;
  };

  const handleTimelinePointerMove = (e) => {
    const drag = dragRef.current;
    const el = timelineRef.current;
    if (!drag || !el || !duration) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width) return;
    const deltaSeconds = ((e.clientX - drag.originX) / rect.width) * duration;

    if (drag.kind === "start") {
      const nextS = clampStartMarker(drag.origStart + deltaSeconds, segEnd, 0.5);
      setSegStart(nextS);
    } else if (drag.kind === "end") {
      const nextE = clampEndMarker(drag.origEnd + deltaSeconds, segStart, duration, 0.5);
      setSegEnd(nextE);
    } else if (drag.kind === "region") {
      const moved = clampSegmentDrag(drag.origStart, drag.origEnd, deltaSeconds, duration);
      setSegStart(moved.start);
      setSegEnd(moved.end);
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const audioInfo = resolvePlayableAudioInfo(track, duration, embedLicenseConfirmed);
  const maxD = duration || 30;
  const startPct = Math.max(0, Math.min(100, (segStart / maxD) * 100));
  const endPct = Math.max(startPct, Math.min(100, (segEnd / maxD) * 100));
  const playPct = Math.max(0, Math.min(100, (currentTime / maxD) * 100));

  return (
    <div
      className="vn-studio-panel"
      style={{ border: "1px solid var(--brand, #8b5cf6)", background: "var(--bg-surface)" }}
      role="region"
      aria-label="Song Segment Editor"
    >
      {hasPreview && (
        <audio
          ref={audioRef}
          src={track.preview_url}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const actual = e.currentTarget.duration;
            if (Number.isFinite(actual) && actual > 0) {
              const rounded = roundTime(actual);
              setDuration(rounded);
              setSegStart((prev) => Math.max(0, Math.min(prev, Math.max(0, rounded - 0.5))));
              setSegEnd((prev) => {
                if (initialEnd !== null && Number.isFinite(Number(initialEnd))) {
                  return Math.min(rounded, Math.max(0.5, roundTime(initialEnd)));
                }
                return roundTime(Math.min(rounded, Math.max(15, prev || 15)));
              });
            }
            setLoadingAudio(false);
          }}
          onTimeUpdate={(e) => {
            const now = e.currentTarget.currentTime;
            setCurrentTime(now);
            if (now >= segEnd) {
              e.currentTarget.pause();
              e.currentTarget.currentTime = segStart;
              setPlaying(false);
            }
          }}
          onError={() => {
            setLoadingAudio(false);
            setPlaying(false);
            setAudioError("Audio preview could not be loaded from provider.");
          }}
          onEnded={() => setPlaying(false)}
        />
      )}

      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {track?.artwork_url ? (
          <img
            src={track.artwork_url}
            alt={track.title}
            style={{ width: 52, height: 52, borderRadius: 10, objectFit: "cover" }}
          />
        ) : (
          <div style={{ width: 52, height: 52, borderRadius: 10, background: "rgba(139,92,246,0.2)", display: "grid", placeItems: "center" }}>
            <Music size={22} />
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ display: "block", fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {track?.title}
          </strong>
          <small style={{ display: "block", color: "var(--text-secondary)", fontSize: 11.5 }}>
            {track?.artist}
            {track?.movie_name ? ` · ${track.movie_name}` : ""}
            {track?.composer ? ` · Composer: ${track.composer}` : ""}
          </small>
          <small style={{ display: "block", color: "var(--text-muted)", fontSize: 10.5 }}>
            {track?.language || "unknown"} · {audioInfo.modeLabel} (
            {duration > 0 ? formatSegmentTime(duration) : loadingAudio ? "Loading…" : "Unavailable"}
            {audioInfo.catalogSeconds ? ` of ${formatSegmentTime(audioInfo.catalogSeconds)} full track` : ""}
            )
          </small>
        </div>
        <button
          type="button"
          className="vn-icon-btn"
          aria-label="Close segment editor"
          onClick={() => {
            stopPlayback();
            onCancel?.();
          }}
        >
          <X size={16} />
        </button>
      </div>

      {/* Interactive Timeline */}
      <div
        ref={timelineRef}
        onPointerMove={handleTimelinePointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        style={{
          position: "relative",
          height: 62,
          borderRadius: 12,
          background: "#0b0b14",
          border: "1px solid var(--border-subtle)",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          padding: "0 6px",
          gap: 3,
          touchAction: "none",
          userSelect: "none",
        }}
      >
        {/* Fallback visual timeline bars */}
        {FALLBACK_BARS.map((h, i) => (
          <div
            key={i}
            style={{
              flex: 1,
              height: `${h}%`,
              borderRadius: 3,
              background: "rgba(148, 163, 184, 0.28)",
            }}
          />
        ))}

        {/* Draggable selected region */}
        <div
          role="slider"
          aria-label="Selected audio region"
          aria-valuemin={0}
          aria-valuemax={maxD}
          aria-valuenow={segStart}
          tabIndex={0}
          onPointerDown={(e) => {
            if (!hasPreview || !duration) return;
            dragRef.current = {
              kind: "region",
              originX: e.clientX,
              origStart: segStart,
              origEnd: segEnd,
            };
          }}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${startPct}%`,
            width: `${Math.max(2, endPct - startPct)}%`,
            background: "rgba(139, 92, 246, 0.28)",
            borderTop: "2px solid var(--brand, #8b5cf6)",
            borderBottom: "2px solid var(--brand, #8b5cf6)",
            cursor: "grab",
          }}
        />

        {/* Start handle */}
        <div
          role="slider"
          aria-label="Segment start handle"
          aria-valuemin={0}
          aria-valuemax={segEnd}
          aria-valuenow={segStart}
          tabIndex={0}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (!hasPreview || !duration) return;
            dragRef.current = {
              kind: "start",
              originX: e.clientX,
              origStart: segStart,
              origEnd: segEnd,
            };
          }}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${startPct}%`,
            transform: "translateX(-50%)",
            width: 12,
            borderRadius: 4,
            background: "var(--brand, #8b5cf6)",
            cursor: "ew-resize",
            zIndex: 3,
          }}
        />

        {/* End handle */}
        <div
          role="slider"
          aria-label="Segment end handle"
          aria-valuemin={segStart}
          aria-valuemax={maxD}
          aria-valuenow={segEnd}
          tabIndex={0}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (!hasPreview || !duration) return;
            dragRef.current = {
              kind: "end",
              originX: e.clientX,
              origStart: segStart,
              origEnd: segEnd,
            };
          }}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${endPct}%`,
            transform: "translateX(-50%)",
            width: 12,
            borderRadius: 4,
            background: "var(--accent-cyan, #22d3ee)",
            cursor: "ew-resize",
            zIndex: 3,
          }}
        />

        {/* Playhead */}
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${playPct}%`,
            width: 2,
            background: "#ffffff",
            pointerEvents: "none",
            zIndex: 4,
          }}
        />
      </div>

      {/* Timestamps & Precise Controls (MM:SS or seconds) */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11.5 }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span>Start</span>
          <input
            type="text"
            aria-label="Segment start time"
            defaultValue={formatSegmentTime(segStart)}
            key={`start-${segStart}`}
            onBlur={(e) => {
              const parsed = parseTimestamp(e.target.value);
              if (Number.isFinite(parsed)) setSegStart(clampStartMarker(parsed, segEnd, 0.5));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                const parsed = parseTimestamp(e.currentTarget.value);
                if (Number.isFinite(parsed)) setSegStart(clampStartMarker(parsed, segEnd, 0.5));
              }
            }}
            className="vn-auth-input"
            style={{ width: 64, padding: "4px 6px", fontSize: 12 }}
            title="Enter MM:SS (e.g. 0:12) or seconds"
          />
          <small style={{ color: "var(--text-muted)" }}>{roundTime(segStart)}s</small>
        </label>

        <span style={{ color: "var(--accent-cyan, #22d3ee)", fontWeight: 600 }}>
          Selected: {formatSegmentTime(Math.max(0, segEnd - segStart))} ({roundTime(Math.max(0, segEnd - segStart))}s)
        </span>

        <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span>End</span>
          <input
            type="text"
            aria-label="Segment end time"
            defaultValue={formatSegmentTime(segEnd)}
            key={`end-${segEnd}`}
            onBlur={(e) => {
              const parsed = parseTimestamp(e.target.value);
              if (Number.isFinite(parsed)) setSegEnd(clampEndMarker(parsed, segStart, maxD, 0.5));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                const parsed = parseTimestamp(e.currentTarget.value);
                if (Number.isFinite(parsed)) setSegEnd(clampEndMarker(parsed, segStart, maxD, 0.5));
              }
            }}
            className="vn-auth-input"
            style={{ width: 64, padding: "4px 6px", fontSize: 12 }}
            title="Enter MM:SS (e.g. 0:27) or seconds"
          />
          <small style={{ color: "var(--text-muted)" }}>{roundTime(segEnd)}s</small>
        </label>
      </div>

      {audioInfo.isPreviewOnly && (
        <small style={{ display: "block", fontSize: 10.5, color: "var(--text-muted)" }}>
          Provider returns authorized {duration > 0 ? `${Math.round(duration)}s` : "30s"} preview audio
          {audioInfo.catalogSeconds ? ` (full track length: ${formatSegmentTime(audioInfo.catalogSeconds)})` : ""}.
          Full-length playback requires commercial sync licensing (<code>MUSIC_EMBED_LICENSE_CONFIRMED=true</code>).
        </small>
      )}

      {/* Playback & Volume Controls */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <Button type="button" size="sm" onClick={handlePlaySegment} disabled={!hasPreview}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
            <span>{playing ? "Pause" : "Preview Segment"}</span>
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={handleReplaySegment} disabled={!hasPreview} title="Replay selected segment">
            <RotateCcw size={14} /> Replay
          </Button>
          <button type="button" className="vn-text-action" onClick={handleReset} style={{ fontSize: 11.5 }}>
            Reset
          </button>
        </div>

        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-muted)" }}>
          <Volume2 size={14} />
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
          />
          <span>{Math.round(volume * 100)}%</span>
        </label>
      </div>

      {/* Validation & Error Messages */}
      {(audioError || !validation.valid) && (
        <p role="alert" className="vn-auth-alert vn-auth-alert--error" style={{ margin: 0, fontSize: 12 }}>
          {audioError || validation.error}
        </p>
      )}

      <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
        {track?.attribution || "Authorized preview metadata"} ·{" "}
        {embedLicenseConfirmed
          ? "Licensed sync active."
          : "Preview-only mode (MUSIC_EMBED_LICENSE_CONFIRMED=false). Not a full-song license."}
      </div>

      {/* Confirm / Cancel */}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            stopPlayback();
            onCancel?.();
          }}
        >
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!validation.valid}
          onClick={() => {
            stopPlayback();
            const metadata = buildMomentMusicMetadata(
              track,
              { start: validation.start, end: validation.end },
              volume,
              embedLicenseConfirmed,
              duration
            );
            onConfirm?.(metadata);
          }}
        >
          Confirm Selection
        </Button>
      </div>
    </div>
  );
}
