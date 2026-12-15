import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_THEME,
  THEMES,
  THEME_STORAGE_KEY,
  readStoredTheme,
  resolveValidTheme,
  saveStoredTheme,
} from "../src/utils/theme.js";

test("THEMES includes all four official VAYNORA themes", () => {
  const ids = THEMES.map((t) => t.id);
  assert.deepEqual(ids, [
    "midnight-violet",
    "ocean-blue",
    "emerald-dark",
    "warm-light",
  ]);
  assert.equal(DEFAULT_THEME, "midnight-violet");
});

test("resolveValidTheme falls back to default for invalid candidates", () => {
  assert.equal(resolveValidTheme("ocean-blue"), "ocean-blue");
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
