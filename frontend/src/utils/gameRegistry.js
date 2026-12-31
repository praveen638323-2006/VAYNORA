/**
 * Single source of truth for VAYNORA Gaming Hub implemented games.
 * Only genuinely playable, tested games belong in PLAYABLE_GAMES with ready: true.
 */

export const GAME_CATEGORIES = [
  { id: "all", label: "All Categories" },
  { id: "strategy", label: "Strategy" },
  { id: "board", label: "Board Games" },
  { id: "puzzle", label: "Puzzle" },
  { id: "classic", label: "Casual & Classic" },
];

export const PLAYABLE_GAMES = [
  {
    id: "chess",
    name: "Chess",
    desc: "Classic 8×8 strategy with full rules, auto-rotation, 8 board themes, 4 piece styles, clocks, resignation & game review.",
    players: "2 Players",
    mode: "both",
    category: "strategy",
    tags: ["board", "multiplayer", "brain", "competitive"],
    featured: true,
    masonrySize: "large",
    ready: true,
  },
  {
    id: "connect-four",
    name: "Connect Four",
    desc: "Drop discs to align four in a row horizontally, vertically, or diagonally. Solo AI (Easy/Medium/Hard), Local 2P & Online.",
    players: "1–2 Players",
    mode: "both",
    category: "strategy",
    tags: ["arcade", "quick", "multiplayer"],
    featured: true,
    masonrySize: "medium",
    ready: true,
  },
  {
    id: "snake-ladder",
    name: "Snake & Ladder",
    desc: "100-cell serpentine adventure board with curved snakes, runged ladders, animated dice, and 2–4 player rooms.",
    players: "2–4 Players",
    mode: "both",
    category: "board",
    tags: ["family", "multiplayer", "casual"],
    featured: true,
    masonrySize: "medium",
    ready: true,
  },
  {
    id: "memory-match",
    name: "Memory Match",
    desc: "Flip cards with smooth 3D transitions, combo streaks, timer pressure & best-score tracking across 3 difficulties.",
    players: "1–2 Players",
    mode: "both",
    category: "puzzle",
    tags: ["brain", "casual", "single"],
    featured: true,
    masonrySize: "small",
    ready: true,
  },
  {
    id: "tic-tac-toe",
    name: "Tic-Tac-Toe",
    desc: "Fast 3×3 strategy classic with Solo AI and real-time online multiplayer.",
    players: "1–2 Players",
    mode: "both",
    category: "classic",
    tags: ["quick", "multiplayer", "casual"],
    featured: false,
    masonrySize: "small",
    ready: true,
  },
  {
    id: "rock-paper-scissors",
    name: "Rock Paper Scissors",
    desc: "Instant simultaneous showdown with secret picks until both players lock in.",
    players: "1–2 Players",
    mode: "both",
    category: "classic",
    tags: ["quick", "multiplayer", "casual"],
    featured: false,
    masonrySize: "small",
    ready: true,
  },
];

export function getGameById(gameId) {
  return PLAYABLE_GAMES.find((g) => g.id === gameId) || null;
}

export function getGameLabel(gameId) {
  return getGameById(gameId)?.name || gameId;
}

export function filterGamesCatalog(
  catalog = PLAYABLE_GAMES,
  {
    query = "",
    filter = "all",
    category = "all",
    sort = "featured",
    favIds = [],
    recentIds = [],
  } = {}
) {
  const q = String(query || "").trim().toLowerCase();
  const favSet = new Set(favIds);
  const recentSet = new Set(recentIds);

  const filtered = catalog.filter((g) => {
    if (!g.ready) return false;
    if (filter === "single" && !(g.mode === "single" || g.mode === "both")) return false;
    if (filter === "multiplayer" && !(g.mode === "multiplayer" || g.mode === "both")) return false;
    if (filter === "favorites" && !favSet.has(g.id)) return false;
    if (filter === "recent" && !recentSet.has(g.id)) return false;
    if (category !== "all" && g.category !== category) return false;
    if (q) {
      const hay = `${g.name} ${g.desc} ${g.category} ${(g.tags || []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (sort === "name") {
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
  }
  if (sort === "recent") {
    const order = new Map(recentIds.map((id, idx) => [id, idx]));
    return [...filtered].sort((a, b) => {
      const ia = order.has(a.id) ? order.get(a.id) : 999;
      const ib = order.has(b.id) ? order.get(b.id) : 999;
      return ia - ib;
    });
  }
  return [...filtered].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
}
