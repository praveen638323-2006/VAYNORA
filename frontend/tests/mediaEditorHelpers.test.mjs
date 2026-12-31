import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCropBoxDrag,
  buildCanvasFilterString,
  clampCropBox,
  clampPreviewHeight,
  clampZoom,
  computeCropRect,
  computeCropRectFromBox,
  computeFitZoom,
  computeRotatedDimensions,
  cropBoxToInsets,
  DEFAULT_PREVIEW_HEIGHT,
  encodePcmChannelsToWav,
  FULL_CROP_BOX,
  hasActiveCropBox,
  insetsToCropBox,
  MAX_PREVIEW_HEIGHT,
  MIN_PREVIEW_HEIGHT,
  splitSeconds,
  validateTrimRange,
} from "../src/utils/mediaEditorHelpers.js";

test("validateTrimRange enforces start < end and duration bounds", () => {
  assert.equal(validateTrimRange(0, 10, 30).valid, true);
  assert.equal(validateTrimRange(10, 10, 30).valid, false);
  assert.equal(validateTrimRange(15, 5, 30).valid, false);
  assert.equal(validateTrimRange(-1, 5, 30).valid, false);
  assert.equal(validateTrimRange(0, 45, 30).valid, false);
  assert.equal(validateTrimRange(0, 5, 0).valid, false);
});

test("splitSeconds splits total seconds into min and sec", () => {
  assert.deepEqual(splitSeconds(125), { min: 2, sec: 5 });
  assert.deepEqual(splitSeconds(0), { min: 0, sec: 0 });
});

test("computeCropRect computes clamped pixel crop region", () => {
  assert.deepEqual(
    computeCropRect(1000, 800, { top: 10, right: 10, bottom: 10, left: 10 }),
    { sx: 100, sy: 80, sw: 800, sh: 640 }
  );
  // Clamps excessive crop insets so dimensions stay valid
  const clamped = computeCropRect(100, 100, { top: 90, right: 90, bottom: 90, left: 90 });
  assert.ok(clamped.sw >= 1 && clamped.sh >= 1);
});

test("encodePcmChannelsToWav produces valid RIFF/WAVE header matching trimmed length", () => {
  const sampleRate = 8000;
  const twoSec = new Float32Array(sampleRate * 2);
  twoSec.fill(0.25);

  const wavBuf = encodePcmChannelsToWav([twoSec], sampleRate, 0.5, 1.5);
  const bytes = new Uint8Array(wavBuf);
  const riff = String.fromCharCode(...bytes.slice(0, 4));
  const wave = String.fromCharCode(...bytes.slice(8, 12));
  assert.equal(riff, "RIFF");
  assert.equal(wave, "WAVE");
  // 1 second mono 16-bit PCM @ 8000 Hz = 16000 bytes + 44-byte header
  assert.equal(wavBuf.byteLength, 44 + 16000);

  // Volume gain scaling (0.0 -> silence)
  const silentWav = encodePcmChannelsToWav([twoSec], sampleRate, 0, 0.1, 0.0);
  const silentView = new DataView(silentWav);
  assert.equal(silentView.getInt16(44, true), 0);
});

test("buildCanvasFilterString formats brightness, contrast, and preset filters", () => {
  assert.equal(
    buildCanvasFilterString({ brightness: 120, contrast: 110, filter: "grayscale" }),
    "brightness(120%) contrast(110%) grayscale(100%)"
  );
  assert.equal(
    buildCanvasFilterString({ brightness: 100, contrast: 100, filter: "none" }),
    "brightness(100%) contrast(100%)"
  );
});

test("clampCropBox and hasActiveCropBox enforce valid percentage bounds", () => {
  assert.equal(hasActiveCropBox(FULL_CROP_BOX), false);
  assert.equal(hasActiveCropBox(null), false);
  assert.equal(hasActiveCropBox({ x: 10, y: 5, w: 60, h: 70 }), true);

  assert.deepEqual(clampCropBox({ x: -10, y: 95, w: 2, h: 2 }), {
    x: 0,
    y: 95,
    w: 5,
    h: 5,
  });
  assert.deepEqual(clampCropBox({ x: 80, y: 80, w: 50, h: 50 }), {
    x: 50,
    y: 50,
    w: 50,
    h: 50,
  });
});

test("computeCropRectFromBox supports arbitrary corner crops and even video dimensions", () => {
  // Small top-left corner crop (not clamped to 45% per side)
  assert.deepEqual(
    computeCropRectFromBox(1000, 800, { x: 0, y: 0, w: 30, h: 25 }),
    { sx: 0, sy: 0, sw: 300, sh: 200 }
  );
  // Even dimensions for video encoders
  const even = computeCropRectFromBox(1280, 720, { x: 10, y: 10, w: 33.3, h: 33.3 }, { even: true });
  assert.equal(even.sw % 2, 0);
  assert.equal(even.sh % 2, 0);
  assert.ok(even.sx + even.sw <= 1280 && even.sy + even.sh <= 720);
});

test("computeRotatedDimensions swaps axes for 90 and 270 degree rotations", () => {
  assert.deepEqual(computeRotatedDimensions(1280, 720, 0, { even: true }), {
    width: 1280,
    height: 720,
    rotation: 0,
  });
  assert.deepEqual(computeRotatedDimensions(1280, 720, 90, { even: true }), {
    width: 720,
    height: 1280,
    rotation: 90,
  });
  assert.deepEqual(computeRotatedDimensions(1281, 721, -90, { even: true }), {
    width: 720,
    height: 1280,
    rotation: 270,
  });
});

test("applyCropBoxDrag moves and resizes crop selections cleanly", () => {
  const base = { x: 20, y: 20, w: 40, h: 40 };
  assert.deepEqual(applyCropBoxDrag(base, "move", 10, -5), {
    x: 30,
    y: 15,
    w: 40,
    h: 40,
  });
  assert.deepEqual(applyCropBoxDrag(base, "se", 15, 10), {
    x: 20,
    y: 20,
    w: 55,
    h: 50,
  });
  assert.deepEqual(applyCropBoxDrag(base, "nw", -10, -10), {
    x: 10,
    y: 10,
    w: 50,
    h: 50,
  });
  // Clamps minimum size when collapsing
  const collapsed = applyCropBoxDrag(base, "e", -100, 0);
  assert.equal(collapsed.w, 5);
});

test("insetsToCropBox and cropBoxToInsets round-trip standard slider crops", () => {
  const insets = { top: 10, right: 15, bottom: 20, left: 5 };
  const box = insetsToCropBox(insets);
  assert.deepEqual(box, { x: 5, y: 10, w: 80, h: 70 });
  assert.deepEqual(cropBoxToInsets(box), insets);
});

test("clampZoom and computeFitZoom preserve aspect ratio without upscaling small media", () => {
  assert.equal(clampZoom(0.05), 0.25);
  assert.equal(clampZoom(10), 4);
  assert.equal(clampZoom(0.754), 0.75);
  assert.equal(clampZoom("invalid"), 1);

  // Small image fits at 100% (no upscale)
  assert.equal(computeFitZoom(300, 200, 800, 400, 24), 1);
  // Large 1600x800 image inside 824x424 viewport (minus 24px padding = 800x400) -> 0.5
  assert.equal(computeFitZoom(1600, 800, 824, 424, 24), 0.5);
  // Tall image constrained by height
  assert.equal(computeFitZoom(800, 1600, 824, 424, 24), 0.25);
});

test("clampPreviewHeight enforces min/max bounds and safe fallback", () => {
  assert.equal(clampPreviewHeight(50), MIN_PREVIEW_HEIGHT);
  assert.equal(clampPreviewHeight(1200), MAX_PREVIEW_HEIGHT);
  assert.equal(clampPreviewHeight(412.6), 413);
  assert.equal(clampPreviewHeight(Number.NaN), DEFAULT_PREVIEW_HEIGHT);
});
