/**
 * Pure helpers for the VAYNORA Song Segment Editor.
 * Respects actual provider preview duration and never invents full-song length.
 */

export function formatSegmentTime(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num < 0) return "0:00";
  const whole = Math.floor(num);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function roundTime(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10) / 10;
}

export function validateSegmentRange(start, end, maxDuration) {
  const s = Number(start);
  const e = Number(end);
  const maxD = Number(maxDuration);

  if (!Number.isFinite(maxD) || maxD <= 0) {
    return {
      valid: false,
      error: "Preview duration is unavailable for this track.",
      start: 0,
      end: 0,
      duration: 0,
    };
  }
  if (!Number.isFinite(s) || !Number.isFinite(e)) {
    return {
      valid: false,
      error: "Start and end timestamps must be valid numbers.",
      start: 0,
      end: roundTime(maxD),
      duration: roundTime(maxD),
    };
  }
  if (s < 0) {
    return {
      valid: false,
      error: "Start time cannot be negative.",
      start: 0,
      end: roundTime(Math.min(e, maxD)),
      duration: roundTime(Math.max(0, Math.min(e, maxD))),
    };
  }
  if (e <= s) {
    return {
      valid: false,
      error: "End time must be greater than start time.",
      start: roundTime(s),
      end: roundTime(e),
      duration: 0,
    };
  }
  if (e > maxD + 0.05) {
    return {
      valid: false,
      error: `End time cannot exceed available preview duration (${formatSegmentTime(maxD)}).`,
      start: roundTime(s),
      end: roundTime(maxD),
      duration: roundTime(Math.max(0, maxD - s)),
    };
  }
  const safeEnd = Math.min(e, maxD);
  return {
    valid: true,
    error: "",
    start: roundTime(s),
    end: roundTime(safeEnd),
    duration: roundTime(safeEnd - s),
  };
}

export function clampSegmentDrag(start, end, deltaSeconds, maxDuration) {
  const maxD = Number(maxDuration);
  if (!Number.isFinite(maxD) || maxD <= 0) return { start: 0, end: 0 };
  const span = Math.max(0.5, Math.min(maxD, Number(end) - Number(start)));
  const proposedStart = Number(start) + Number(deltaSeconds || 0);
  const nextStart = Math.max(0, Math.min(maxD - span, proposedStart));
  return {
    start: roundTime(nextStart),
    end: roundTime(nextStart + span),
  };
}

export function clampStartMarker(proposedStart, currentEnd, minGap = 0.5) {
  const s = Number(proposedStart);
  const e = Number(currentEnd);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return roundTime(Math.max(0, Math.min(e - minGap, s)));
}

export function clampEndMarker(proposedEnd, currentStart, maxDuration, minGap = 0.5) {
  const e = Number(proposedEnd);
  const s = Number(currentStart);
  const maxD = Number(maxDuration);
  if (!Number.isFinite(e) || !Number.isFinite(s) || !Number.isFinite(maxD) || maxD <= 0) {
    return 0;
  }
  return roundTime(Math.max(s + minGap, Math.min(maxD, e)));
}

export function parseTimestamp(input) {
  if (typeof input === "number") return Number.isFinite(input) ? input : NaN;
  const raw = String(input ?? "").trim();
  if (!raw) return NaN;
  if (raw.includes(":")) {
    const parts = raw.split(":");
    if (parts.length !== 2) return NaN;
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0 || secs >= 60) {
      return NaN;
    }
    return roundTime(mins * 60 + secs);
  }
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? roundTime(num) : NaN;
}

export function resolvePlayableAudioInfo(track, loadedDuration, embedLicenseConfirmed = false) {
  const catalogSeconds =
    track?.duration_ms && Number.isFinite(Number(track.duration_ms))
      ? roundTime(Number(track.duration_ms) / 1000)
      : null;
  const playableSeconds =
    Number.isFinite(Number(loadedDuration)) && Number(loadedDuration) > 0
      ? roundTime(Number(loadedDuration))
      : null;

  const isPreviewOnly =
    !embedLicenseConfirmed ||
    (catalogSeconds !== null && playableSeconds !== null && playableSeconds < catalogSeconds - 2);

  return {
    catalogSeconds,
    playableSeconds,
    isPreviewOnly,
    modeLabel: isPreviewOnly ? "Preview only" : "Full track",
    rightsStatus: isPreviewOnly ? "preview_only" : "licensed",
  };
}

export function buildMomentMusicMetadata(track, segment, volume, embedLicenseConfirmed = false, loadedDuration = null) {
  const safeVol = Math.max(0, Math.min(1, Number.isFinite(Number(volume)) ? Number(volume) : 0.8));
  const info = resolvePlayableAudioInfo(track, loadedDuration, embedLicenseConfirmed);
  return {
    provider_id: track.provider_id ?? null,
    provider_slug: track.provider_slug || "itunes",
    provider_track_id: String(track.provider_track_id || ""),
    title: track.title || "",
    artist: track.artist || "",
    composer: track.composer || null,
    movie_name: track.movie_name || null,
    album: track.album || null,
    language: track.language || "unknown",
    artwork_url: track.artwork_url || null,
    preview_reference: track.preview_url || null,
    preview_url: track.preview_url || null,
    track_duration_seconds: info.catalogSeconds,
    playable_duration_seconds: info.playableSeconds,
    segment_start: roundTime(segment.start),
    segment_end: roundTime(segment.end),
    segment_duration: roundTime(Math.max(0, segment.end - segment.start)),
    volume: Math.round(safeVol * 100) / 100,
    attribution: track.attribution || "Metadata & preview via authorized provider",
    territory: track.region_code || "IN",
    rights_status: info.rightsStatus,
  };
}
