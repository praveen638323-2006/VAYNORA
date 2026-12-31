/**
 * Pure, testable helpers for VAYNORA media editor (crop math, trim validation,
 * and real PCM RIFF/WAVE encoding for Web Audio trimmed output).
 */

export function formatClock(totalSeconds = 0) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function splitSeconds(val = 0) {
  const safe = Math.max(0, Math.floor(Number(val) || 0));
  return { min: Math.floor(safe / 60), sec: safe % 60 };
}

export function clampSeconds(val, maxDuration) {
  const max = Math.max(0, Number(maxDuration) || 0);
  return Math.max(0, Math.min(max, Number(val) || 0));
}

export function validateTrimRange(startSec, endSec, durationSec) {
  const start = Number(startSec);
  const end = Number(endSec);
  const duration = Number(durationSec);
  if (!Number.isFinite(duration) || duration <= 0) {
    return { valid: false, reason: "Media duration is not available yet." };
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { valid: false, reason: "Start and end timestamps must be valid numbers." };
  }
  if (start < 0 || end > Math.ceil(duration) + 0.01) {
    return { valid: false, reason: "Trim timestamps must be within the media duration." };
  }
  if (start >= end) {
    return { valid: false, reason: "Start time must be before end time." };
  }
  return { valid: true, reason: "" };
}

/**
 * Compute pixel crop rectangle from percentage insets (0–45 each side).
 */
export function computeCropRect(width, height, insets = { top: 0, right: 0, bottom: 0, left: 0 }) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const leftPct = Math.max(0, Math.min(45, Number(insets.left) || 0)) / 100;
  const rightPct = Math.max(0, Math.min(45, Number(insets.right) || 0)) / 100;
  const topPct = Math.max(0, Math.min(45, Number(insets.top) || 0)) / 100;
  const bottomPct = Math.max(0, Math.min(45, Number(insets.bottom) || 0)) / 100;

  const sx = Math.round(w * leftPct);
  const sy = Math.round(h * topPct);
  const sw = Math.max(1, Math.round(w * (1 - leftPct - rightPct)));
  const sh = Math.max(1, Math.round(h * (1 - topPct - bottomPct)));
  return { sx, sy, sw, sh };
}

export const FULL_CROP_BOX = { x: 0, y: 0, w: 100, h: 100 };

export function clampCropBox(box = FULL_CROP_BOX, minSize = 5) {
  const min = Math.max(1, Math.min(50, Number(minSize) || 5));
  let x = Number(box?.x);
  let y = Number(box?.y);
  let w = Number(box?.w);
  let h = Number(box?.h);
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(y)) y = 0;
  if (!Number.isFinite(w)) w = 100;
  if (!Number.isFinite(h)) h = 100;

  w = Math.max(min, Math.min(100, w));
  h = Math.max(min, Math.min(100, h));
  x = Math.max(0, Math.min(100 - w, x));
  y = Math.max(0, Math.min(100 - h, y));
  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    w: Number(w.toFixed(2)),
    h: Number(h.toFixed(2)),
  };
}

export function insetsToCropBox(insets = { top: 0, right: 0, bottom: 0, left: 0 }) {
  const left = Math.max(0, Math.min(95, Number(insets?.left) || 0));
  const right = Math.max(0, Math.min(95, Number(insets?.right) || 0));
  const top = Math.max(0, Math.min(95, Number(insets?.top) || 0));
  const bottom = Math.max(0, Math.min(95, Number(insets?.bottom) || 0));
  return clampCropBox({
    x: left,
    y: top,
    w: Math.max(5, 100 - left - right),
    h: Math.max(5, 100 - top - bottom),
  });
}

export function cropBoxToInsets(box = FULL_CROP_BOX) {
  const b = clampCropBox(box);
  return {
    top: Math.max(0, Math.min(45, Math.round(b.y))),
    left: Math.max(0, Math.min(45, Math.round(b.x))),
    right: Math.max(0, Math.min(45, Math.round(100 - (b.x + b.w)))),
    bottom: Math.max(0, Math.min(45, Math.round(100 - (b.y + b.h)))),
  };
}

export function hasActiveCropBox(box) {
  if (!box) return false;
  return (
    Number(box.x) > 0.1 ||
    Number(box.y) > 0.1 ||
    Number(box.w) < 99.9 ||
    Number(box.h) < 99.9
  );
}

export function computeCropRectFromBox(width, height, box = FULL_CROP_BOX, { even = false } = {}) {
  const w = Math.max(2, Math.round(Number(width) || 2));
  const h = Math.max(2, Math.round(Number(height) || 2));
  const b = clampCropBox(box);
  let sx = Math.max(0, Math.min(w - 2, Math.round((w * b.x) / 100)));
  let sy = Math.max(0, Math.min(h - 2, Math.round((h * b.y) / 100)));
  let sw = Math.max(2, Math.min(w - sx, Math.round((w * b.w) / 100)));
  let sh = Math.max(2, Math.min(h - sy, Math.round((h * b.h) / 100)));
  if (even) {
    sw = Math.max(2, sw - (sw % 2));
    sh = Math.max(2, sh - (sh % 2));
    if (sx + sw > w) sx = Math.max(0, w - sw);
    if (sy + sh > h) sy = Math.max(0, h - sh);
  }
  return { sx, sy, sw, sh };
}

export function computeRotatedDimensions(width, height, rotation = 0, { even = false } = {}) {
  const w = Math.max(2, Math.round(Number(width) || 2));
  const h = Math.max(2, Math.round(Number(height) || 2));
  const norm = ((Math.round(Number(rotation) || 0) % 360) + 360) % 360;
  const swap = norm === 90 || norm === 270;
  let outW = swap ? h : w;
  let outH = swap ? w : h;
  if (even) {
    outW = Math.max(2, outW - (outW % 2));
    outH = Math.max(2, outH - (outH % 2));
  }
  return { width: outW, height: outH, rotation: norm };
}

export function applyCropBoxDrag(startBox, handle, dxPct, dyPct, minSize = 5) {
  const s = clampCropBox(startBox, minSize);
  const dx = Number(dxPct) || 0;
  const dy = Number(dyPct) || 0;

  if (handle === "move") {
    return clampCropBox({ x: s.x + dx, y: s.y + dy, w: s.w, h: s.h }, minSize);
  }

  let left = s.x;
  let top = s.y;
  let right = s.x + s.w;
  let bottom = s.y + s.h;

  if (handle.includes("w")) left = Math.max(0, Math.min(right - minSize, s.x + dx));
  if (handle.includes("e")) right = Math.min(100, Math.max(left + minSize, s.x + s.w + dx));
  if (handle.includes("n")) top = Math.max(0, Math.min(bottom - minSize, s.y + dy));
  if (handle.includes("s")) bottom = Math.min(100, Math.max(top + minSize, s.y + s.h + dy));

  return clampCropBox({ x: left, y: top, w: right - left, h: bottom - top }, minSize);
}

export const PREVIEW_ZOOM_PRESETS = [0.5, 0.75, 1];
export const DEFAULT_PREVIEW_HEIGHT = 340;
export const MIN_PREVIEW_HEIGHT = 200;
export const MAX_PREVIEW_HEIGHT = 640;

export function clampZoom(value, min = 0.25, max = 4) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Number(Math.max(min, Math.min(max, num)).toFixed(2));
}

export function computeFitZoom(naturalWidth, naturalHeight, viewportWidth, viewportHeight, padding = 24) {
  const nw = Number(naturalWidth) || 0;
  const nh = Number(naturalHeight) || 0;
  const vw = Math.max(1, (Number(viewportWidth) || 1) - padding);
  const vh = Math.max(1, (Number(viewportHeight) || 1) - padding);
  if (nw <= 0 || nh <= 0) return 1;
  return clampZoom(Math.min(1, vw / nw, vh / nh), 0.1, 1);
}

export function clampPreviewHeight(height, min = MIN_PREVIEW_HEIGHT, max = MAX_PREVIEW_HEIGHT) {
  const num = Number(height);
  if (!Number.isFinite(num)) return DEFAULT_PREVIEW_HEIGHT;
  return Math.round(Math.max(min, Math.min(max, num)));
}

export function buildCanvasFilterString({ brightness = 100, contrast = 100, filter = "none" } = {}) {
  const b = Math.max(20, Math.min(200, Number(brightness) || 100));
  const c = Math.max(20, Math.min(200, Number(contrast) || 100));
  const base = [`brightness(${b}%)`, `contrast(${c}%)`];
  if (filter === "grayscale") base.push("grayscale(100%)");
  else if (filter === "sepia") base.push("sepia(90%)");
  else if (filter === "vivid") base.push("saturate(145%)");
  else if (filter === "warm") base.push("sepia(28%) saturate(125%)");
  else if (filter === "cool") base.push("hue-rotate(18deg) saturate(110%)");
  return base.join(" ");
}

/**
 * Encode sliced Float32 PCM channel arrays into a valid 16-bit RIFF/WAVE ArrayBuffer.
 * Passes backend magic-byte signature validation (`RIFF` + `WAVE`).
 */
export function encodePcmChannelsToWav(channels, sampleRate, startSec = 0, endSec = null, gain = 1.0) {
  const numChannels = Math.max(1, channels.length);
  const totalFrames = channels[0]?.length || 0;
  const safeRate = Math.max(8000, Math.round(Number(sampleRate) || 44100));

  const startFrame = Math.max(0, Math.min(totalFrames, Math.floor(startSec * safeRate)));
  const endFrame =
    endSec == null
      ? totalFrames
      : Math.max(startFrame, Math.min(totalFrames, Math.floor(endSec * safeRate)));
  const frameCount = endFrame - startFrame;
  if (frameCount <= 0) {
    throw new Error("Selected audio trim range is empty.");
  }

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  const safeGain = Math.max(0, Math.min(2, Number.isFinite(Number(gain)) ? Number(gain) : 1.0));
  let offset = 44;
  for (let i = 0; i < frameCount; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = Math.max(-1, Math.min(1, (channels[ch][startFrame + i] || 0) * safeGain));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return buffer;
}
