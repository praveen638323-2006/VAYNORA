import test from "node:test";
import assert from "node:assert/strict";
import {
  CHAT_BG_PRESETS,
  DEFAULT_CHAT_BG,
  DEFAULT_THEME,
  THEMES,
  THEME_STORAGE_KEY,
  readStoredChatBg,
  readStoredConversationBg,
  readStoredTheme,
  removeStoredConversationBg,
  resolveChatBgLayers,
  resolveValidTheme,
  saveStoredChatBg,
  saveStoredConversationBg,
  saveStoredTheme,
} from "../src/utils/theme.js";

test("THEMES retains 8 visually distinct presets and safely migrates removed IDs", () => {
  const ids = THEMES.map((t) => t.id);
  assert.deepEqual(ids, [
    "midnight-violet",
    "amoled-black",
    "warm-light",
    "pastel-dream",
    "ocean-blue",
    "emerald-dark",
    "sunset-warm",
    "cyber-neon",
  ]);
  assert.equal(DEFAULT_THEME, "midnight-violet");
  // Removed duplicate IDs migrate safely to their closest retained equivalent
  assert.equal(resolveValidTheme("midnight-blue"), "ocean-blue");
  assert.equal(resolveValidTheme("midnight-dark"), "amoled-black");
  assert.equal(resolveValidTheme("purple-night"), "midnight-violet");
  assert.equal(resolveValidTheme("forest-nature"), "emerald-dark");
  assert.equal(resolveValidTheme("glass-ocean"), "ocean-blue");
  assert.equal(resolveValidTheme("minimal-light"), "warm-light");
});

test("resolveValidTheme falls back to default for invalid candidates", () => {
  assert.equal(resolveValidTheme("ocean-blue"), "ocean-blue");
  assert.equal(resolveValidTheme("amoled-black"), "amoled-black");
  assert.equal(resolveValidTheme("warm-light"), "warm-light");
  assert.equal(resolveValidTheme("unknown-theme"), DEFAULT_THEME);
  assert.equal(resolveValidTheme(null), DEFAULT_THEME);
});

test("saveStoredTheme and readStoredTheme persist valid theme in storage", () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };

  assert.equal(readStoredTheme(mockStorage), DEFAULT_THEME);

  saveStoredTheme("emerald-dark", mockStorage);
  assert.equal(map.get(THEME_STORAGE_KEY), "emerald-dark");
  assert.equal(readStoredTheme(mockStorage), "emerald-dark");

  saveStoredTheme("invalid", mockStorage);
  assert.equal(readStoredTheme(mockStorage), DEFAULT_THEME);
});

test("custom chat background preferences persist per user and validate image URLs", () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };

  assert.deepEqual(readStoredChatBg(1, mockStorage), DEFAULT_CHAT_BG);

  const saved = saveStoredChatBg(
    {
      mode: "custom",
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      opacity: 0.45,
      fit: "contain",
    },
    1,
    mockStorage
  );
  assert.equal(saved.ok, true);
  assert.equal(readStoredChatBg(1, mockStorage).mode, "custom");
  assert.equal(readStoredChatBg(1, mockStorage).fit, "contain");
  // User 2 must remain isolated on default background
  assert.equal(readStoredChatBg(2, mockStorage).mode, "default");

  // Reject non-image URL
  saveStoredChatBg({ mode: "custom", imageDataUrl: "javascript:alert(1)" }, 1, mockStorage);
  assert.equal(readStoredChatBg(1, mockStorage).mode, "default");
});

test("per-conversation chat backgrounds are isolated and support presets and overlays", () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };

  assert.equal(CHAT_BG_PRESETS.length >= 6, true);

  saveStoredConversationBg(
    { mode: "preset", presetId: "ocean-breeze", opacity: 0.5, fit: "cover", overlay: "dark" },
    10,
    101,
    mockStorage
  );
  saveStoredConversationBg(
    { mode: "preset", presetId: "warm-sand", opacity: 0.7, fit: "contain", overlay: "light" },
    10,
    102,
    mockStorage
  );

  const bgA = readStoredConversationBg(10, 101, mockStorage);
  const bgB = readStoredConversationBg(10, 102, mockStorage);
  const bgOtherUser = readStoredConversationBg(20, 101, mockStorage);

  assert.equal(bgA.presetId, "ocean-breeze");
  assert.equal(bgB.presetId, "warm-sand");
  assert.equal(bgB.overlay, "light");
  assert.equal(bgOtherUser, null);

  const layersA = resolveChatBgLayers(bgA);
  assert.equal(layersA.active, true);
  assert.match(layersA.overlayColor, /^rgba\(6, 9, 18,/);

  const layersB = resolveChatBgLayers(bgB);
  assert.equal(layersB.active, true);
  assert.match(layersB.overlayColor, /^rgba\(248, 250, 252,/);

  removeStoredConversationBg(10, 101, mockStorage);
  assert.equal(readStoredConversationBg(10, 101, mockStorage), null);
  assert.equal(readStoredConversationBg(10, 102, mockStorage).presetId, "warm-sand");
});
