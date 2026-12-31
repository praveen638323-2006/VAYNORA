import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMomentMusicMetadata,
  clampEndMarker,
  clampSegmentDrag,
  clampStartMarker,
  formatSegmentTime,
  parseTimestamp,
  resolvePlayableAudioInfo,
  validateSegmentRange,
} from "../src/utils/songSegmentHelpers.js";

test("formatSegmentTime formats valid and invalid inputs safely", () => {
  assert.equal(formatSegmentTime(0), "0:00");
  assert.equal(formatSegmentTime(7.8), "0:07");
  assert.equal(formatSegmentTime(75), "1:15");
  assert.equal(formatSegmentTime(-5), "0:00");
  assert.equal(formatSegmentTime(NaN), "0:00");
});

test("validateSegmentRange enforces bounds, ordering, and duration metadata", () => {
  assert.equal(validateSegmentRange(5, 20, 30).valid, true);
  assert.equal(validateSegmentRange(5, 20, 30).duration, 15);
  assert.equal(validateSegmentRange(-1, 10, 30).valid, false);
  assert.equal(validateSegmentRange(15, 10, 30).valid, false);
  assert.equal(validateSegmentRange(5, 45, 30).valid, false);
  assert.equal(validateSegmentRange(NaN, 10, 30).valid, false);
  assert.equal(validateSegmentRange(0, 10, 0).valid, false);
});

test("clampSegmentDrag, clampStartMarker, and clampEndMarker stay within preview bounds", () => {
  assert.deepEqual(clampSegmentDrag(5, 15, 25, 30), { start: 20, end: 30 });
  assert.deepEqual(clampSegmentDrag(5, 15, -20, 30), { start: 0, end: 10 });
  assert.equal(clampStartMarker(25, 20), 19.5);
  assert.equal(clampEndMarker(50, 10, 30), 30);
});

test("buildMomentMusicMetadata preserves preview_only rights when license flag is false", () => {
  const meta = buildMomentMusicMetadata(
    {
      provider_id: 1,
      provider_slug: "itunes",
      provider_track_id: "12345",
      title: "Badass",
      artist: "Anirudh",
      movie_name: "Leo",
      artwork_url: "https://example.com/a.jpg",
      preview_url: "https://example.com/p.m4a",
      region_code: "IN",
    },
    { start: 5, end: 20 },
    0.75,
    false
  );
  assert.equal(meta.segment_duration, 15);
  assert.equal(meta.rights_status, "preview_only");
  assert.equal(meta.territory, "IN");
  assert.equal(meta.volume, 0.75);
});

test("parseTimestamp and resolvePlayableAudioInfo support arbitrary full-track ranges honestly", () => {
  assert.equal(parseTimestamp("01:20"), 80);
  assert.equal(parseTimestamp("1:50"), 110);
  assert.equal(parseTimestamp("45.5"), 45.5);
  assert.equal(Number.isNaN(parseTimestamp("1:99")), true);
  assert.equal(Number.isNaN(parseTimestamp("-5")), true);

  // Arbitrary 30s selection inside a licensed 5:12 (312s) full track
  const fullRange = validateSegmentRange(parseTimestamp("01:20"), parseTimestamp("01:50"), 312);
  assert.equal(fullRange.valid, true);
  assert.equal(fullRange.start, 80);
  assert.equal(fullRange.end, 110);
  assert.equal(fullRange.duration, 30);

  // Preview-only when license flag is false even if catalog length is 5:12
  const previewInfo = resolvePlayableAudioInfo({ duration_ms: 312000 }, 30, false);
  assert.equal(previewInfo.isPreviewOnly, true);
  assert.equal(previewInfo.catalogSeconds, 312);
  assert.equal(previewInfo.playableSeconds, 30);
  assert.equal(previewInfo.rightsStatus, "preview_only");

  // Full track only when licensed AND playable audio matches full duration
  const licensedFull = resolvePlayableAudioInfo({ duration_ms: 312000 }, 312, true);
  assert.equal(licensedFull.isPreviewOnly, false);
  assert.equal(licensedFull.rightsStatus, "licensed");

  // Never mark a 30s preview as full track even if flag is true
  const shortEvenIfLicensed = resolvePlayableAudioInfo({ duration_ms: 312000 }, 30, true);
  assert.equal(shortEvenIfLicensed.isPreviewOnly, true);
});
