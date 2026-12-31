import { useCallback, useEffect, useState } from "react";
import {
  Award,
  Clock,
  Crown,
  Gamepad2,
  Heart,
  History,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trophy,
  User,
  Users,
  Wifi,
} from "lucide-react";
import API from "../../api";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import ChessGame from "../games/ChessGame";
import ConnectFourGame from "../games/ConnectFourGame";
import GameArtwork from "../games/GameArtwork";
import GameSplashScreen from "../games/GameSplashScreen";
import MemoryMatchGame from "../games/MemoryMatchGame";
import SnakeLadderGame from "../games/SnakeLadderGame";
import { useSocket } from "../../hooks/useSocket";
import { useToast } from "../../hooks/useToast";
import {
  GAME_CATEGORIES,
  PLAYABLE_GAMES,
  filterGamesCatalog,
  getGameLabel,
} from "../../utils/gameRegistry";
import "../games/Games.css";

const GAMES_CATALOG = PLAYABLE_GAMES;

const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function checkTttWinner(board) {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line: [a, b, c] };
    }
  }
  return null;
}

function pickRandomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

/* Preserved existing Solo Tic-Tac-Toe */
function SoloTicTacToe({ onBack }) {
  const [board, setBoard] = useState(Array(9).fill(null));
  const result = checkTttWinner(board);
  const draw = !result && board.every(Boolean);

  const playCell = (idx) => {
    if (board[idx] || result || draw) return;
    const next = [...board];
    next[idx] = "X";
    if (!checkTttWinner(next) && next.some((c) => c === null)) {
      const open = next.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
      const aiPick = pickRandomItem(open);
      next[aiPick] = "O";
    }
    setBoard(next);
  };

  return (
    <div className="vn-card" style={{ padding: 24, maxWidth: 420 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Tic-Tac-Toe (Solo)</h2>
        <Button size="sm" variant="secondary" onClick={onBack}>Back</Button>
      </div>
      <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--text-secondary)" }}>
        {result ? `${result.winner === "X" ? "You win!" : "CPU wins!"}` : draw ? "Draw!" : "Your turn (X)"}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 16 }}>
        {board.map((cell, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => playCell(idx)}
            style={{
              height: 76,
              borderRadius: 12,
              border: `1px solid ${result?.line?.includes(idx) ? "var(--accent-cyan)" : "var(--border-subtle)"}`,
              background: "var(--bg-surface-alt)",
              color: cell === "X" ? "var(--brand-soft)" : "var(--accent-cyan)",
              fontSize: 28,
              fontWeight: 700,
              cursor: cell || result ? "default" : "pointer",
            }}
          >
            {cell || ""}
          </button>
        ))}
      </div>
      <Button size="sm" onClick={() => setBoard(Array(9).fill(null))}>
        <RotateCcw size={14} /> Rematch
      </Button>
    </div>
  );
}

/* Preserved existing Solo Rock Paper Scissors */
function SoloRps({ onBack }) {
  const [scores, setScores] = useState({ you: 0, cpu: 0 });
  const [last, setLast] = useState(null);
  const picks = ["rock", "paper", "scissors"];
  const beats = { rock: "scissors", paper: "rock", scissors: "paper" };

  const choose = (you) => {
    const cpu = pickRandomItem(picks);
    let outcome = "Draw";
    if (you !== cpu) {
      if (beats[you] === cpu) {
        outcome = "You Win!";
        setScores((s) => ({ ...s, you: s.you + 1 }));
      } else {
        outcome = "CPU Wins";
        setScores((s) => ({ ...s, cpu: s.cpu + 1 }));
      }
    }
    setLast({ you, cpu, outcome });
  };

  return (
    <div className="vn-card" style={{ padding: 24, maxWidth: 420 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Rock Paper Scissors (Solo)</h2>
        <Button size="sm" variant="secondary" onClick={onBack}>Back</Button>
      </div>
      <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--text-secondary)" }}>
        Score — You: <strong>{scores.you}</strong> · CPU: <strong>{scores.cpu}</strong>
      </p>
      <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
        {picks.map((pick) => (
          <Button key={pick} size="sm" variant="secondary" onClick={() => choose(pick)}>
            {pick.toUpperCase()}
          </Button>
        ))}
      </div>
      {last && (
        <p style={{ margin: "0 0 14px", fontSize: 13 }}>
          You picked <strong>{last.you}</strong> · CPU picked <strong>{last.cpu}</strong> — <strong>{last.outcome}</strong>
        </p>
      )}
      <Button size="sm" onClick={() => { setScores({ you: 0, cpu: 0 }); setLast(null); }}>
        <RotateCcw size={14} /> Reset
      </Button>
    </div>
  );
}

function gameLabel(type) {
  return getGameLabel(type);
}

function GamesView({ user }) {
  const { socket } = useSocket();
  const toast = useToast();
  const [filter, setFilter] = useState("all");
  const [category, setCategory] = useState("all");
  const [sortBy, setSortBy] = useState("featured");
  const [gameSearch, setGameSearch] = useState("");
  const [favGames, setFavGames] = useState(() => {
    try {
      const raw = localStorage.getItem(`vaynora_fav_games:${user?.id || "anon"}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [activeLocalGame, setActiveLocalGame] = useState(null);
  const [splashGameId, setSplashGameId] = useState(null);
  const [multiSession, setMultiSession] = useState(null);
  const [joinCode, setJoinCode] = useState("");
  const [summary, setSummary] = useState({
    stats: { games_played: 0, wins: 0, losses: 0, draws: 0, win_rate: 0 },
    active_rooms: [],
    recently_played: [],
    achievements: [],
    leaderboard: [],
    online_friends: [],
  });
  const [lbPeriod, setLbPeriod] = useState("all");
  const [lbGame, setLbGame] = useState("all");
  const [leaderboard, setLeaderboard] = useState([]);
  const [loadingSummary, setLoadingSummary] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoadingSummary(true);
    try {
      const res = await API.get("/games/summary");
      if (res.data?.success) {
        setSummary(res.data);
        setLeaderboard(res.data.leaderboard || []);
      }
    } catch {
      // Keep empty honest states when offline
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadSummary();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadSummary]);

  useEffect(() => {
    let cancelled = false;
    API.get("/games/leaderboard", { params: { period: lbPeriod, game_type: lbGame } })
      .then((res) => {
        if (!cancelled && res.data?.success) {
          setLeaderboard(res.data.leaderboard || []);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lbPeriod, lbGame]);

  useEffect(() => {
    if (!socket) return undefined;
    const onUpdate = (payload) => {
      if (payload?.game) {
        setMultiSession(payload.game);
        if (payload.game.status === "finished") {
          loadSummary();
        }
      }
    };
    const onInvite = (payload) => {
      if (payload?.game?.game_id) {
        toast.success(`${payload.from_user || "A friend"} invited you to ${gameLabel(payload.game.game_type)} (Code: ${payload.game.game_id})`);
      }
    };
    socket.on("game:updated", onUpdate);
    socket.on("game:invite", onInvite);
    return () => {
      socket.off("game:updated", onUpdate);
      socket.off("game:invite", onInvite);
    };
  }, [socket, toast, loadSummary]);

  const startMultiplayer = (gameType, invitedUserId = null) => {
    if (!socket?.connected) {
      toast.error("Realtime connection is offline.");
      return;
    }
    const payload = { game_type: gameType };
    if (invitedUserId) payload.invited_user_id = invitedUserId;
    socket.emit("game:create", payload, (ack) => {
      if (ack?.success) {
        setMultiSession(ack.game);
        toast.success(`Room created! Code: ${ack.game.game_id}`);
      } else {
        toast.error(ack?.message || "Unable to create game room.");
      }
    });
  };

  const joinMultiplayer = (codeOverride = "") => {
    const code = (codeOverride || joinCode).trim().toUpperCase();
    if (!code || !socket?.connected) return;
    socket.emit("game:join", { game_id: code }, (ack) => {
      if (ack?.success) {
        setMultiSession(ack.game);
        setJoinCode("");
      } else {
        toast.error(ack?.message || "Unable to join game room.");
      }
    });
  };

  const sendMove = (move) => {
    if (!multiSession || !socket?.connected) return;
    socket.emit("game:move", { game_id: multiSession.game_id, move }, (ack) => {
      if (!ack?.success) toast.error(ack?.message || "Invalid move.");
    });
  };

  const requestRematch = () => {
    if (!multiSession || !socket?.connected) return;
    socket.emit("game:rematch", { game_id: multiSession.game_id }, (ack) => {
      if (!ack?.success) toast.error(ack?.message || "Rematch unavailable.");
    });
  };

  const leaveMulti = () => {
    if (multiSession && socket?.connected) {
      socket.emit("game:leave", { game_id: multiSession.game_id });
    }
    setMultiSession(null);
    loadSummary();
  };

  const inviteFriend = (friendId) => {
    if (!multiSession || !socket?.connected) {
      startMultiplayer("chess", friendId);
      return;
    }
    socket.emit("game:invite_contact", { game_id: multiSession.game_id, user_id: friendId }, (ack) => {
      if (ack?.success) toast.success("Invitation sent!");
      else toast.error(ack?.message || "Could not send invite.");
    });
  };

  const toggleFavGame = (gameId, e) => {
    e?.stopPropagation?.();
    setFavGames((prev) => {
      const next = prev.includes(gameId)
        ? prev.filter((id) => id !== gameId)
        : [...prev, gameId];
      try {
        localStorage.setItem(`vaynora_fav_games:${user?.id || "anon"}`, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const recentIdsList = (summary.recently_played || []).map((m) => m.game_type);
  const recentGameIds = new Set(recentIdsList);

  const visibleGames = filterGamesCatalog(GAMES_CATALOG, {
    query: gameSearch,
    filter,
    category,
    sort: sortBy,
    favIds: favGames,
    recentIds: recentIdsList,
  });

  const featuredGames = GAMES_CATALOG.filter((g) => g.featured);
  const spotlightGame = featuredGames[0];

  return (
    <main className="vn-workspace-view" aria-label="VAYNORA Game Zone">
      <div className="vn-view-container">
        {splashGameId ? (
          <GameSplashScreen
            gameId={splashGameId}
            onPlayLocal={() => {
              const target = splashGameId;
              setSplashGameId(null);
              setActiveLocalGame(target);
            }}
            onPlayOnline={() => {
              const target = splashGameId;
              setSplashGameId(null);
              startMultiplayer(target);
            }}
            onBack={() => setSplashGameId(null)}
          />
        ) : activeLocalGame === "tic-tac-toe" ? (
          <SoloTicTacToe onBack={() => setActiveLocalGame(null)} />
        ) : activeLocalGame === "rock-paper-scissors" ? (
          <SoloRps onBack={() => setActiveLocalGame(null)} />
        ) : activeLocalGame === "chess" ? (
          <ChessGame mode="local" onBack={() => setActiveLocalGame(null)} />
        ) : activeLocalGame === "connect-four" ? (
          <ConnectFourGame mode="ai" onBack={() => setActiveLocalGame(null)} />
        ) : activeLocalGame === "snake-ladder" ? (
          <SnakeLadderGame mode="local" onBack={() => setActiveLocalGame(null)} />
        ) : activeLocalGame === "memory-match" ? (
          <MemoryMatchGame mode="solo" onBack={() => { setActiveLocalGame(null); loadSummary(); }} />
        ) : multiSession ? (
          multiSession.game_type === "chess" ? (
            <ChessGame
              mode="online"
              session={multiSession}
              currentUserId={user?.id}
              onMove={sendMove}
              onRematch={requestRematch}
              onBack={leaveMulti}
            />
          ) : multiSession.game_type === "connect-four" ? (
            <ConnectFourGame
              mode="online"
              session={multiSession}
              currentUserId={user?.id}
              onMove={sendMove}
              onRematch={requestRematch}
              onBack={leaveMulti}
            />
          ) : multiSession.game_type === "snake-ladder" ? (
            <SnakeLadderGame
              mode="online"
              session={multiSession}
              currentUserId={user?.id}
              onMove={sendMove}
              onRematch={requestRematch}
              onBack={leaveMulti}
            />
          ) : multiSession.game_type === "memory-match" ? (
            <MemoryMatchGame
              mode="online"
              session={multiSession}
              currentUserId={user?.id}
              onMove={sendMove}
              onRematch={requestRematch}
              onBack={leaveMulti}
            />
          ) : (
            /* Preserved existing multiplayer Tic-Tac-Toe & RPS room view */
            <div className="vn-card" style={{ padding: 24, maxWidth: 480 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>
                  {gameLabel(multiSession.game_type)} · Code: <code>{multiSession.game_id}</code>
                </h2>
                <Button size="sm" variant="secondary" onClick={leaveMulti}>Leave</Button>
              </div>
              <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--text-secondary)" }}>
                Status: <strong>{multiSession.status}</strong> · Players: {multiSession.players.map((p) => p.full_name).join(" vs ")}
              </p>

              {multiSession.game_type === "tic-tac-toe" ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 14 }}>
                  {(multiSession.state?.board || []).map((cell, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={multiSession.status !== "active" || multiSession.turn_user_id !== user?.id || Boolean(cell)}
                      onClick={() => sendMove({ index: idx })}
                      style={{
                        height: 76,
                        borderRadius: 12,
                        border: `1px solid ${multiSession.state?.winning_line?.includes(idx) ? "var(--accent-cyan)" : "var(--border-subtle)"}`,
                        background: "var(--bg-surface-alt)",
                        color: cell === "X" ? "var(--brand-soft)" : "var(--accent-cyan)",
                        fontSize: 28,
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {cell || ""}
                    </button>
                  ))}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    {["rock", "paper", "scissors"].map((pick) => (
                      <Button
                        key={pick}
                        size="sm"
                        variant="secondary"
                        disabled={multiSession.status !== "active"}
                        onClick={() => sendMove({ choice: pick })}
                      >
                        {pick.toUpperCase()}
                      </Button>
                    ))}
                  </div>
                  {multiSession.state?.last_round && (
                    <p style={{ margin: 0, fontSize: 13 }}>
                      Last round winner: <strong>{multiSession.state.last_round.winner_id ? (multiSession.players.find((p) => p.id === multiSession.state.last_round.winner_id)?.full_name || "Player") : "Draw"}</strong>
                    </p>
                  )}
                </div>
              )}

              {multiSession.status === "finished" && (
                <Button size="sm" onClick={requestRematch}>
                  <RotateCcw size={14} /> Rematch
                </Button>
              )}
            </div>
          )
        ) : (
          <>
            {/* Hero */}
            <section className="vn-gz-hero">
              <div>
                <p className="vn-eyebrow" style={{ margin: 0 }}>VAYNORA ARCADE · PHASE 1</p>
                <h1>Game Zone</h1>
                <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", maxWidth: 540 }}>
                  Play Chess, Connect Four, Snake &amp; Ladder, Memory Match, Tic-Tac-Toe, and Rock Paper Scissors solo or live with friends.
                </p>
              </div>
              <div className="vn-gz-stats-row">
                <div className="vn-gz-stat-pill"><strong>{summary.stats.games_played}</strong><span>Played</span></div>
                <div className="vn-gz-stat-pill"><strong>{summary.stats.wins}</strong><span>Wins</span></div>
                <div className="vn-gz-stat-pill"><strong>{summary.stats.win_rate}%</strong><span>Win Rate</span></div>
                <div className="vn-gz-stat-pill"><strong>{summary.achievements.length}</strong><span>Badges</span></div>
              </div>
            </section>

            {/* Continue Playing / Active Rooms */}
            {summary.active_rooms?.length > 0 && (
              <section className="vn-gz-section">
                <div className="vn-gz-section-head">
                  <h2><Clock size={17} color="var(--accent-cyan)" /> Continue Playing</h2>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                  {summary.active_rooms.map((room) => (
                    <div key={room.game_id} className="vn-card" style={{ padding: 12, display: "flex", alignItems: "center", gap: 12 }}>
                      <div>
                        <strong style={{ fontSize: 13.5 }}>{gameLabel(room.game_type)}</strong>
                        <small style={{ display: "block", color: "var(--text-muted)" }}>Room {room.game_id} · {room.status}</small>
                      </div>
                      <Button size="sm" onClick={() => setMultiSession(room)}>Resume</Button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Discovery: Search, Sort, Filters & Private Rooms */}
            <section className="vn-gz-section">
              <div className="vn-card" style={{ padding: 14, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <div style={{ position: "relative", minWidth: 180 }}>
                    <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                    <input
                      type="text"
                      value={gameSearch}
                      onChange={(e) => setGameSearch(e.target.value)}
                      placeholder="Search games..."
                      aria-label="Search games"
                      className="vn-auth-input"
                      style={{ paddingLeft: 30, paddingTop: 6, paddingBottom: 6, fontSize: 12.5, width: "100%" }}
                    />
                  </div>
                  {gameSearch && (
                    <Button size="sm" variant="secondary" onClick={() => setGameSearch("")}>
                      Clear
                    </Button>
                  )}
                  <select
                    aria-label="Sort games"
                    className="vn-auth-input"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    style={{ width: "auto", padding: "5px 8px", fontSize: 12.5 }}
                  >
                    <option value="featured">Featured</option>
                    <option value="name">A–Z</option>
                    <option value="recent">Recently Played</option>
                  </select>
                  <Button size="sm" variant={filter === "all" ? "primary" : "secondary"} onClick={() => setFilter("all")}>All Games</Button>
                  <Button size="sm" variant={filter === "favorites" ? "primary" : "secondary"} onClick={() => setFilter("favorites")}><Heart size={13} /> Favorites ({favGames.length})</Button>
                  <Button size="sm" variant={filter === "recent" ? "primary" : "secondary"} onClick={() => setFilter("recent")}><History size={13} /> Recent</Button>
                  <Button size="sm" variant={filter === "single" ? "primary" : "secondary"} onClick={() => setFilter("single")}><User size={14} /> Single Player</Button>
                  <Button size="sm" variant={filter === "multiplayer" ? "primary" : "secondary"} onClick={() => setFilter("multiplayer")}><Users size={14} /> Multiplayer</Button>
                  {GAME_CATEGORIES.map((cat) => (
                    <Button
                      key={cat.id}
                      size="sm"
                      variant={category === cat.id ? "primary" : "secondary"}
                      onClick={() => setCategory(cat.id)}
                    >
                      {cat.label}
                    </Button>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="Room code..."
                    className="vn-auth-input"
                    style={{ width: 150, padding: "6px 10px" }}
                  />
                  <Button size="sm" variant="secondary" disabled={!joinCode.trim()} onClick={() => joinMultiplayer()}>
                    Join Room
                  </Button>
                </div>
              </div>
            </section>

            {/* Poki-Inspired Dense Masonry Showcase */}
            <section className="vn-gz-section" aria-label="Discover Playable Games">
              <div className="vn-gz-section-head">
                <h2><Sparkles size={17} color="#a78bfa" /> Play Now — Masonry Showcase</h2>
                <small style={{ color: "var(--text-muted)" }}>{GAMES_CATALOG.length} playable games live</small>
              </div>
              <div className="vn-gz-masonry">
                {GAMES_CATALOG.map((game) => {
                  const isFav = favGames.includes(game.id);
                  return (
                    <button
                      key={`tile-${game.id}`}
                      type="button"
                      className={`vn-gz-tile vn-gz-tile--${game.masonrySize || "small"}`}
                      onClick={() => setSplashGameId(game.id)}
                      aria-label={`Open ${game.name}`}
                    >
                      <GameArtwork gameId={game.id} />
                      <span
                        role="button"
                        tabIndex={0}
                        className={`vn-gz-fav-btn${isFav ? " active" : ""}`}
                        aria-label={isFav ? `Remove ${game.name} from favorites` : `Add ${game.name} to favorites`}
                        onClick={(e) => toggleFavGame(game.id, e)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") toggleFavGame(game.id, e);
                        }}
                      >
                        <Heart size={13} fill={isFav ? "currentColor" : "none"} />
                      </span>
                      <div className="vn-gz-tile-label">
                        <strong>{game.name}</strong>
                        <span>{game.category}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Featured Spotlight */}
            {spotlightGame && (
              <section className="vn-gz-featured-spot" aria-label="Featured Game Spotlight">
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <p className="vn-eyebrow" style={{ margin: 0, color: "#c4b5fd" }}>FEATURED SPOTLIGHT · {spotlightGame.category.toUpperCase()}</p>
                  <h2 style={{ margin: 0, fontSize: "clamp(22px, 3vw, 28px)" }}>{spotlightGame.name}</h2>
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>{spotlightGame.desc}</p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                    <Button size="sm" onClick={() => setSplashGameId(spotlightGame.id)}>
                      <Play size={14} /> Play Now
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => startMultiplayer(spotlightGame.id)}>
                      Host Private Room
                    </Button>
                  </div>
                </div>
                <div style={{ borderRadius: 14, overflow: "hidden", aspectRatio: "16/9", boxShadow: "0 16px 36px rgba(0,0,0,0.45)", border: "1px solid rgba(255,255,255,0.12)" }}>
                  <GameArtwork gameId={spotlightGame.id} />
                </div>
              </section>
            )}

            {/* Featured Games */}
            <section className="vn-gz-section">
              <div className="vn-gz-section-head">
                <h2><Sparkles size={17} color="#fbbf24" /> Featured Games</h2>
              </div>
              <div className="vn-gz-grid">
                {featuredGames.map((game) => {
                  const isFav = favGames.includes(game.id);
                  return (
                    <article key={game.id} className="vn-gz-card">
                      <div className="vn-gz-artwork">
                        <GameArtwork gameId={game.id} />
                        <button
                          type="button"
                          className={`vn-gz-fav-btn${isFav ? " active" : ""}`}
                          aria-label={isFav ? `Remove ${game.name} from favorites` : `Add ${game.name} to favorites`}
                          aria-pressed={isFav}
                          onClick={(e) => toggleFavGame(game.id, e)}
                        >
                          <Heart size={14} fill={isFav ? "currentColor" : "none"} />
                        </button>
                        <span className="vn-gz-card-badge">{game.players}</span>
                      </div>
                      <div className="vn-gz-card-body">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <h3>{game.name}</h3>
                          {recentGameIds.has(game.id) && (
                            <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 99, background: "rgba(34,211,238,0.16)", color: "#22d3ee", fontWeight: 600 }}>Recent</span>
                          )}
                        </div>
                        <p>{game.desc}</p>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <Button size="sm" onClick={() => setSplashGameId(game.id)}>
                            <Play size={13} /> Play Now
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => startMultiplayer(game.id)}>
                            Host Room
                          </Button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            {/* All / Filtered Games */}
            <section className="vn-gz-section">
              <div className="vn-gz-section-head">
                <h2><Gamepad2 size={17} color="var(--brand-soft)" /> All Games ({visibleGames.length})</h2>
              </div>
              {visibleGames.length === 0 ? (
                <div className="vn-card" style={{ padding: 20, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
                  No games match your current search or filter.
                </div>
              ) : (
                <div className="vn-gz-grid">
                  {visibleGames.map((game) => {
                    const isFav = favGames.includes(game.id);
                    return (
                      <article key={game.id} className="vn-gz-card">
                        <div className="vn-gz-artwork">
                          <GameArtwork gameId={game.id} />
                          <button
                            type="button"
                            className={`vn-gz-fav-btn${isFav ? " active" : ""}`}
                            aria-label={isFav ? `Remove ${game.name} from favorites` : `Add ${game.name} to favorites`}
                            aria-pressed={isFav}
                            onClick={(e) => toggleFavGame(game.id, e)}
                          >
                            <Heart size={14} fill={isFav ? "currentColor" : "none"} />
                          </button>
                          <span className="vn-gz-card-badge">{game.players}</span>
                        </div>
                        <div className="vn-gz-card-body">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                            <h3>{game.name}</h3>
                            <small style={{ color: "var(--text-muted)", textTransform: "capitalize" }}>{game.category}</small>
                          </div>
                          <p>{game.desc}</p>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <Button size="sm" onClick={() => setSplashGameId(game.id)}>Play Solo / Local</Button>
                            <Button size="sm" variant="secondary" onClick={() => startMultiplayer(game.id)}>Host Match</Button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Friends Online, Leaderboard, Achievements, Recently Played */}
            <div className="vn-gz-panels">
              {/* Leaderboard */}
              <section className="vn-card" style={{ padding: 16 }}>
                <div className="vn-gz-section-head">
                  <h2><Trophy size={16} color="#fbbf24" /> Leaderboard</h2>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <select className="vn-auth-input" value={lbGame} onChange={(e) => setLbGame(e.target.value)} style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}>
                      <option value="all">All Games</option>
                      {GAMES_CATALOG.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                    <select className="vn-auth-input" value={lbPeriod} onChange={(e) => setLbPeriod(e.target.value)} style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}>
                      <option value="all">All-Time</option>
                      <option value="weekly">Weekly</option>
                      <option value="daily">Daily</option>
                    </select>
                  </div>
                </div>
                {loadingSummary && leaderboard.length === 0 ? (
                  <small style={{ color: "var(--text-muted)" }}>Loading rankings…</small>
                ) : leaderboard.length === 0 ? (
                  <small style={{ color: "var(--text-muted)" }}>No completed matches yet. Play a game to appear on the leaderboard!</small>
                ) : (
                  <div style={{ display: "grid", gap: 6 }}>
                    {leaderboard.map((entry) => (
                      <div key={entry.user_id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 8px", borderRadius: 10, background: "var(--bg-surface-alt)" }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                          <strong style={{ width: 20, color: entry.rank === 1 ? "#fbbf24" : "var(--text-muted)" }}>#{entry.rank}</strong>
                          <Avatar name={entry.full_name} src={entry.profile_picture} size={26} />
                          <span style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.full_name}</span>
                        </span>
                        <small style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{entry.wins}W · {entry.win_rate}%</small>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Friends Online */}
              <section className="vn-card" style={{ padding: 16 }}>
                <div className="vn-gz-section-head">
                  <h2><Wifi size={16} color="#34d399" /> Friends Online</h2>
                </div>
                {summary.online_friends?.length === 0 ? (
                  <small style={{ color: "var(--text-muted)" }}>No friends online right now. Share a room code to invite someone!</small>
                ) : (
                  <div style={{ display: "grid", gap: 6 }}>
                    {summary.online_friends.map((f) => (
                      <div key={f.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 8px", borderRadius: 10, background: "var(--bg-surface-alt)" }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                          <Avatar name={f.full_name} src={f.profile_picture} size={26} />
                          <span style={{ fontSize: 13 }}>{f.full_name}</span>
                        </span>
                        <Button size="sm" variant="secondary" onClick={() => inviteFriend(f.id)}>Invite</Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Achievements */}
              <section className="vn-card" style={{ padding: 16 }}>
                <div className="vn-gz-section-head">
                  <h2><Award size={16} color="#c084fc" /> Achievements</h2>
                </div>
                {summary.achievements?.length === 0 ? (
                  <small style={{ color: "var(--text-muted)" }}>Complete matches to unlock real achievements.</small>
                ) : (
                  <div style={{ display: "grid", gap: 6 }}>
                    {summary.achievements.map((a) => (
                      <div key={a.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 9px", borderRadius: 10, background: "var(--bg-surface-alt)" }}>
                        <Crown size={15} color="#fbbf24" />
                        <div>
                          <strong style={{ fontSize: 12.5, display: "block" }}>{a.title}</strong>
                          <small style={{ color: "var(--text-muted)" }}>{a.description}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Recently Played */}
              <section className="vn-card" style={{ padding: 16 }}>
                <div className="vn-gz-section-head">
                  <h2><History size={16} color="var(--accent-cyan)" /> Recently Played</h2>
                </div>
                {summary.recently_played?.length === 0 ? (
                  <small style={{ color: "var(--text-muted)" }}>Your recent completed matches will appear here.</small>
                ) : (
                  <div style={{ display: "grid", gap: 6 }}>
                    {summary.recently_played.map((m) => (
                      <div key={m.match_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 8px", borderRadius: 10, background: "var(--bg-surface-alt)", fontSize: 12.5 }}>
                        <span>{gameLabel(m.game_type)} ({m.mode})</span>
                        <strong style={{ color: m.result === "win" ? "#34d399" : m.result === "loss" ? "#f87171" : "var(--text-muted)", textTransform: "uppercase", fontSize: 11 }}>
                          {m.result}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default GamesView;
