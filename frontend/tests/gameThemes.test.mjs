import test from "node:test";
import assert from "node:assert/strict";
import {
  CHESS_BOARD_THEMES,
  CHESS_PIECE_STYLES,
  DEFAULT_CHESS_APPEARANCE,
  readGameAppearance,
  resetGameAppearance,
  sanitizeChessAppearance,
  saveGameAppearance,
} from "../src/utils/gameThemes.js";
import {
  DEFAULT_AUDIO_PREFS,
  getGameAudioPrefs,
  saveGameAudioPrefs,
} from "../src/utils/gameSound.js";

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("Chess themes include all 8 presets, 4 piece styles, custom colors, and reset", () => {
  assert.equal(CHESS_BOARD_THEMES.length, 8);
  assert.equal(CHESS_PIECE_STYLES.length, 4);

  const storage = makeStorage();
  assert.deepEqual(readGameAppearance(1, "chess", storage), DEFAULT_CHESS_APPEARANCE);

  saveGameAppearance(
    1,
    "chess",
    {
      themeId: "custom",
      pieceStyle: "premium3d",
      light: "#fafafa",
      dark: "#123456",
      selected: "#ff00ff",
      legal: "#00ff00",
      lastMove: "#ffff00",
      check: "#ff0000",
    },
    storage
  );

  const saved = readGameAppearance(1, "chess", storage);
  assert.equal(saved.pieceStyle, "premium3d");
  assert.equal(saved.light, "#fafafa");
  assert.equal(saved.dark, "#123456");

  // User 2 stays isolated on default
  assert.deepEqual(readGameAppearance(2, "chess", storage), DEFAULT_CHESS_APPEARANCE);

  // Invalid hex falls back safely
  const sanitized = sanitizeChessAppearance({ light: "not-a-color", pieceStyle: "unknown" });
  assert.equal(sanitized.light, DEFAULT_CHESS_APPEARANCE.light);
  assert.equal(sanitized.pieceStyle, "classic");

  resetGameAppearance(1, "chess", storage);
  assert.deepEqual(readGameAppearance(1, "chess", storage), DEFAULT_CHESS_APPEARANCE);
});

test("Unified game audio prefs keep music and SFX independently configurable", () => {
  const storage = makeStorage();
  assert.equal(getGameAudioPrefs(1, storage).musicEnabled, DEFAULT_AUDIO_PREFS.musicEnabled);

  saveGameAudioPrefs(
    {
      masterVolume: 0.9,
      musicEnabled: true,
      musicVolume: 0.4,
      sfxEnabled: false,
      sfxVolume: 0.6,
    },
    1,
    storage
  );

  const p1 = getGameAudioPrefs(1, storage);
  assert.equal(p1.musicEnabled, true);
  assert.equal(p1.musicVolume, 0.4);
  assert.equal(p1.sfxEnabled, false);
  assert.equal(p1.masterVolume, 0.9);
});
