import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_DESIGN,
  FONT_FAMILIES,
  STORY_TEMPLATES,
  TEXT_EFFECTS,
  buildBackgroundStyle,
  buildTextEffectStyle,
  clampStickerCoord,
  resolveFontStack,
} from "../src/utils/momentStudioPresets.js";

test("momentStudioPresets provides 10 fonts, 6+ effects, and 8 templates", () => {
  assert.equal(FONT_FAMILIES.length, 10);
  assert.ok(TEXT_EFFECTS.length >= 6);
  assert.equal(STORY_TEMPLATES.length, 8);
});

test("resolveFontStack falls back cleanly for unknown fonts", () => {
  assert.equal(resolveFontStack("nonexistent"), FONT_FAMILIES[0].stack);
  assert.ok(resolveFontStack("script").includes("cursive"));
});

test("buildBackgroundStyle builds solid, 2-color, and 3-color gradients", () => {
  assert.equal(buildBackgroundStyle({ ...DEFAULT_DESIGN, bgType: "solid", color1: "#112233" }), "#112233");
  assert.ok(buildBackgroundStyle({ ...DEFAULT_DESIGN, bgType: "gradient2", bgAngle: 90 }).includes("90deg"));
  assert.ok(buildBackgroundStyle({ ...DEFAULT_DESIGN, bgType: "gradient3", color3: "#00ff00" }).includes("#00ff00"));
});

test("buildTextEffectStyle and clampStickerCoord produce safe styles and bounds", () => {
  assert.ok(buildTextEffectStyle({ effect: "neon", textColor: "#fff" }).textShadow);
  assert.ok(buildTextEffectStyle({ effect: "glass", textColor: "#fff" }).backdropFilter);
  assert.equal(clampStickerCoord(-20), 8);
  assert.equal(clampStickerCoord(150), 92);
  assert.equal(clampStickerCoord(50), 50);
});
