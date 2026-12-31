export const CHESS_BOARD_THEMES = [
  {
    id: "classic-wooden",
    name: "Classic Wooden",
    light: "#f0d9b5",
    dark: "#b58863",
    selected: "#8b5cf6",
    legal: "#6d28d9",
    lastMove: "#f59e0b",
    check: "#dc2626",
  },
  {
    id: "premium-walnut",
    name: "Premium Walnut",
    light: "#e6ccb2",
    dark: "#7f5539",
    selected: "#6366f1",
    legal: "#4338ca",
    lastMove: "#d97706",
    check: "#ef4444",
  },
  {
    id: "modern-blue",
    name: "Modern Blue",
    light: "#dee3e6",
    dark: "#5d8aa8",
    selected: "#8b5cf6",
    legal: "#0284c7",
    lastMove: "#38bdf8",
    check: "#ef4444",
  },
  {
    id: "emerald-green",
    name: "Emerald Green",
    light: "#eeeed2",
    dark: "#769656",
    selected: "#6366f1",
    legal: "#059669",
    lastMove: "#eab308",
    check: "#dc2626",
  },
  {
    id: "purple-royal",
    name: "Purple Royal",
    light: "#e9d5ff",
    dark: "#6d28d9",
    selected: "#22d3ee",
    legal: "#06b6d4",
    lastMove: "#f472b6",
    check: "#ef4444",
  },
  {
    id: "minimal-grey",
    name: "Minimal Grey",
    light: "#e2e8f0",
    dark: "#64748b",
    selected: "#8b5cf6",
    legal: "#334155",
    lastMove: "#0ea5e9",
    check: "#ef4444",
  },
  {
    id: "midnight",
    name: "Midnight",
    light: "#94a3b8",
    dark: "#1e293b",
    selected: "#a78bfa",
    legal: "#22d3ee",
    lastMove: "#38bdf8",
    check: "#f87171",
  },
  {
    id: "ivory-classic",
    name: "Ivory Classic",
    light: "#faf3e0",
    dark: "#9c7a54",
    selected: "#7c3aed",
    legal: "#0f766e",
    lastMove: "#f59e0b",
    check: "#dc2626",
  },
];

export const CHESS_PIECE_STYLES = [
  { id: "classic", name: "Classic", desc: "Balanced Staunton ivory & obsidian" },
  { id: "modern", name: "Modern", desc: "Cool pearl & slate crisp contrast" },
  { id: "minimal", name: "Minimal", desc: "Clean flat silhouettes" },
  { id: "premium3d", name: "Premium 3D", desc: "Elevated shading & warm highlights" },
];

export const DEFAULT_CHESS_APPEARANCE = {
  themeId: "classic-wooden",
  pieceStyle: "classic",
  light: "#f0d9b5",
  dark: "#b58863",
  selected: "#8b5cf6",
  legal: "#6d28d9",
  lastMove: "#f59e0b",
  check: "#dc2626",
};

const VALID_HEX = /^#[0-9a-f]{6}$/i;

function safeHex(candidate, fallback) {
  return typeof candidate === "string" && VALID_HEX.test(candidate.trim())
    ? candidate.trim().toLowerCase()
    : fallback;
}

export function sanitizeChessAppearance(candidate) {
  if (!candidate || typeof candidate !== "object") return { ...DEFAULT_CHESS_APPEARANCE };
  const matchedPreset = CHESS_BOARD_THEMES.find((t) => t.id === candidate.themeId);
  const base = matchedPreset || DEFAULT_CHESS_APPEARANCE;
  const pieceStyle = CHESS_PIECE_STYLES.some((p) => p.id === candidate.pieceStyle)
    ? candidate.pieceStyle
    : "classic";
  return {
    themeId: matchedPreset ? matchedPreset.id : "custom",
    pieceStyle,
    light: safeHex(candidate.light, base.light),
    dark: safeHex(candidate.dark, base.dark),
    selected: safeHex(candidate.selected, base.selected),
    legal: safeHex(candidate.legal, base.legal),
    lastMove: safeHex(candidate.lastMove, base.lastMove),
    check: safeHex(candidate.check, base.check),
  };
}

function appearanceKey(userId, gameId) {
  return `vaynora_game_theme:${userId || "anon"}:${gameId}`;
}

export function readGameAppearance(
  userId,
  gameId = "chess",
  storage = globalThis?.localStorage
) {
  try {
    const raw = storage?.getItem?.(appearanceKey(userId, gameId));
    if (!raw) return { ...DEFAULT_CHESS_APPEARANCE };
    return sanitizeChessAppearance(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CHESS_APPEARANCE };
  }
}

export function saveGameAppearance(
  userId,
  gameId,
  prefs,
  storage = globalThis?.localStorage
) {
  const clean = sanitizeChessAppearance(prefs);
  try {
    storage?.setItem?.(appearanceKey(userId, gameId), JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function resetGameAppearance(
  userId,
  gameId = "chess",
  storage = globalThis?.localStorage
) {
  try {
    storage?.removeItem?.(appearanceKey(userId, gameId));
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_CHESS_APPEARANCE };
}
