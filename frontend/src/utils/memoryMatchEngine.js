export const MEMORY_DIFFICULTIES = {
  easy: { id: "easy", label: "Easy (4×3)", pairs: 6, cols: 4 },
  medium: { id: "medium", label: "Medium (4×4)", pairs: 8, cols: 4 },
  hard: { id: "hard", label: "Hard (6×4)", pairs: 12, cols: 6 },
};

export const MEMORY_SYMBOL_META = {
  star: { emoji: "⭐", color: "#fbbf24" },
  heart: { emoji: "💜", color: "#c084fc" },
  moon: { emoji: "🌙", color: "#60a5fa" },
  sun: { emoji: "☀️", color: "#f97316" },
  bolt: { emoji: "⚡", color: "#facc15" },
  flame: { emoji: "🔥", color: "#fb7185" },
  diamond: { emoji: "💎", color: "#22d3ee" },
  crown: { emoji: "👑", color: "#eab308" },
  music: { emoji: "🎵", color: "#34d399" },
  leaf: { emoji: "🍀", color: "#4ade80" },
  anchor: { emoji: "⚓", color: "#94a3b8" },
  rocket: { emoji: "🚀", color: "#a78bfa" },
};

const SYMBOLS = Object.keys(MEMORY_SYMBOL_META);

export function createMemoryDeck(difficulty = "medium") {
  const cfg = MEMORY_DIFFICULTIES[difficulty] || MEMORY_DIFFICULTIES.medium;
  const chosen = SYMBOLS.slice(0, cfg.pairs);
  const deck = [...chosen, ...chosen];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function calculateMemoryScore({ pairs, moves, elapsedSeconds }) {
  const base = pairs * 150;
  const movePenalty = Math.max(0, moves - pairs) * 12;
  const timePenalty = Math.floor(elapsedSeconds / 2) * 3;
  return Math.max(50, base - movePenalty - timePenalty);
}

const BEST_SCORE_PREFIX = "vaynora_memory_best_";

export function readMemoryBestScore(difficulty = "medium", storage = globalThis?.localStorage) {
  try {
    const raw = storage?.getItem?.(`${BEST_SCORE_PREFIX}${difficulty}`);
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return 0;
  }
}

export function saveMemoryBestScore(difficulty = "medium", score = 0, storage = globalThis?.localStorage) {
  const prev = readMemoryBestScore(difficulty, storage);
  if (score > prev) {
    try {
      storage?.setItem?.(`${BEST_SCORE_PREFIX}${difficulty}`, String(score));
    } catch {
      // ignore storage errors
    }
    return score;
  }
  return prev;
}
