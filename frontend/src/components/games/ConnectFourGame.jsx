import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CircleDot,
  Pause,
  Play,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import {
  C4_COLS,
  applyConnectFourMove,
  createConnectFourState,
  pickConnectFourAiColumn,
} from "../../utils/connectFourEngine";
import {
  getGameSoundVolume,
  isGameSoundMuted,
  playGameSound,
  setGameSoundMuted,
  setGameSoundVolume,
} from "../../utils/gameSound";

export default function ConnectFourGame({
  mode = "ai", // "ai" | "local" | "online"
  session = null,
  currentUserId = null,
  onMove = null,
  onRematch = null,
  onBack = null,
}) {
  const [localState, setLocalState] = useState(() => createConnectFourState());
  const [difficulty, setDifficulty] = useState("medium");
  const [playMode, setPlayMode] = useState(mode === "online" ? "online" : mode);
  const [hoverCol, setHoverCol] = useState(null);
  const [paused, setPaused] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [restartConfirmOpen, setRestartConfirmOpen] = useState(false);
  const [scores, setScores] = useState({ R: 0, Y: 0 });
  const [countdown, setCountdown] = useState(null);
  const [muted, setMuted] = useState(() => isGameSoundMuted());
  const [volume, setVolume] = useState(() => getGameSoundVolume());

  const isOnline = mode === "online" && Boolean(session);
  const state = isOnline ? session.state : localState;
  const gameOver = isOnline ? session.status === "finished" : Boolean(state.winner_symbol || state.draw);
  const isMyTurn = isOnline ? session.turn_user_id === currentUserId && session.status === "active" : true;
  const hasMoves = (state.move_history || []).length > 0;

  const winningSet = useMemo(() => {
    const s = new Set();
    for (const [r, c] of state.winning_cells || []) s.add(`${r}-${c}`);
    return s;
  }, [state.winning_cells]);

  // Brief countdown tick on restart/start
  useEffect(() => {
    if (countdown === null) return undefined;
    if (countdown <= 0) {
      const clearId = setTimeout(() => setCountdown(null), 150);
      return () => clearTimeout(clearId);
    }
    const id = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 550);
    return () => clearTimeout(id);
  }, [countdown]);

  // AI turn in solo mode
  useEffect(() => {
    if (isOnline || playMode !== "ai" || gameOver || paused || countdown !== null || state.turn_symbol !== "Y") {
      return undefined;
    }
    const timer = setTimeout(() => {
      const col = pickConnectFourAiColumn(state, difficulty, "Y");
      if (col >= 0) {
        const res = applyConnectFourMove(state, col, "Y");
        if (res.state) {
          setLocalState(res.state);
          if (res.state.winner_symbol) {
            setScores((s) => ({ ...s, [res.state.winner_symbol]: s[res.state.winner_symbol] + 1 }));
            playGameSound("win");
          } else {
            playGameSound("drop");
          }
        }
      }
    }, 380);
    return () => clearTimeout(timer);
  }, [isOnline, playMode, gameOver, paused, countdown, state, difficulty]);

  const dropInColumn = (col) => {
    if (gameOver || paused || countdown !== null || !isMyTurn) return;
    if (isOnline) {
      onMove?.({ col });
      playGameSound("drop");
      return;
    }
    if (playMode === "ai" && state.turn_symbol === "Y") return;
    const res = applyConnectFourMove(state, col, state.turn_symbol);
    if (res.error) {
      playGameSound("error");
      return;
    }
    setLocalState(res.state);
    if (res.state.winner_symbol) {
      setScores((s) => ({ ...s, [res.state.winner_symbol]: s[res.state.winner_symbol] + 1 }));
      playGameSound("win");
    } else {
      playGameSound("drop");
    }
  };

  // Keyboard support: 1-7 keys drop a disc in columns 1-7
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.target?.tagName === "INPUT" || e.target?.tagName === "SELECT") return;
      const num = Number(e.key);
      if (num >= 1 && num <= C4_COLS) {
        e.preventDefault();
        dropInColumn(num - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const doRestart = () => {
    if (isOnline) {
      onRematch?.();
      return;
    }
    setLocalState(createConnectFourState());
    setPaused(false);
    setCountdown(3);
  };

  const handleRestartClick = () => {
    if (!isOnline && hasMoves && !gameOver) {
      setRestartConfirmOpen(true);
      return;
    }
    doRestart();
  };

  const handleExitClick = () => {
    if (hasMoves && !gameOver) {
      setExitConfirmOpen(true);
      return;
    }
    onBack?.();
  };

  const statusText = gameOver
    ? state.draw
      ? "It's a Draw!"
      : `${state.winner_symbol === "R" ? "Red" : "Yellow"} wins!`
    : paused
      ? "Game Paused"
      : isOnline && session.status === "waiting"
        ? "Waiting for opponent…"
        : `${state.turn_symbol === "R" ? "Red" : "Yellow"}'s turn`;

  const redName = isOnline ? session.players?.find((p) => p.symbol === "R")?.full_name || "Red" : "Red (P1)";
  const yellowName = isOnline
    ? session.players?.find((p) => p.symbol === "Y")?.full_name || "Yellow"
    : playMode === "ai"
      ? `AI (${difficulty})`
      : "Yellow (P2)";

  return (
    <div className="vn-card" style={{ padding: 20, maxWidth: 660 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, display: "flex", alignItems: "center", gap: 8 }}>
            <CircleDot size={18} color="#facc15" /> Connect Four {isOnline ? `· Room ${session.game_id}` : ""}
          </h2>
          <small style={{ color: "var(--text-secondary)", fontWeight: 600 }}>{statusText}</small>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="vn-icon-btn"
            aria-label={muted ? "Unmute game sounds" : "Mute game sounds"}
            onClick={() => setMuted(setGameSoundMuted(!muted))}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.1"
            aria-label="Sound volume"
            value={muted ? 0 : volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(setGameSoundVolume(v));
              if (v > 0 && muted) setMuted(setGameSoundMuted(false));
            }}
            style={{ width: 64 }}
          />
          {!isOnline && !gameOver && (
            <Button size="sm" variant="secondary" onClick={() => setPaused((p) => !p)}>
              {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? "Resume" : "Pause"}
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={handleExitClick}>
            <ArrowLeft size={14} /> Back
          </Button>
        </div>
      </div>

      {/* Player Scoreboard */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12 }}>
        <div style={{ padding: "8px 12px", borderRadius: 12, background: "var(--bg-surface-alt)", border: state.turn_symbol === "R" && !gameOver ? "2px solid #ef4444" : "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <span style={{ width: 14, height: 14, borderRadius: "50%", background: "#ef4444", display: "inline-block" }} />
            {redName}
          </span>
          {!isOnline && <strong>{scores.R}</strong>}
        </div>
        <div style={{ padding: "8px 12px", borderRadius: 12, background: "var(--bg-surface-alt)", border: state.turn_symbol === "Y" && !gameOver ? "2px solid #facc15" : "1px solid var(--border-subtle)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <span style={{ width: 14, height: 14, borderRadius: "50%", background: "#facc15", display: "inline-block" }} />
            {yellowName}
          </span>
          {!isOnline && <strong>{scores.Y}</strong>}
        </div>
      </div>

      {!isOnline && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
          <Button size="sm" variant={playMode === "ai" ? "primary" : "secondary"} onClick={() => { setPlayMode("ai"); setLocalState(createConnectFourState()); setScores({ R: 0, Y: 0 }); }}>vs AI</Button>
          <Button size="sm" variant={playMode === "local" ? "primary" : "secondary"} onClick={() => { setPlayMode("local"); setLocalState(createConnectFourState()); setScores({ R: 0, Y: 0 }); }}>Local 2P</Button>
          {playMode === "ai" && (
            <select
              className="vn-auth-input"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
              style={{ width: "auto", padding: "5px 8px", fontSize: 12.5 }}
            >
              <option value="easy">Easy AI</option>
              <option value="medium">Medium AI</option>
              <option value="hard">Hard AI</option>
            </select>
          )}
          <small style={{ color: "var(--text-muted)" }}>Tip: Press keys 1–7 to drop a disc.</small>
        </div>
      )}

      {gameOver && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, padding: 12, marginBottom: 12, borderRadius: 12, background: "linear-gradient(135deg, rgba(139,92,246,0.2), rgba(34,211,238,0.18))", border: "1px solid rgba(34,211,238,0.45)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 14.5, fontWeight: 700 }}>
            <Trophy size={18} color="#fbbf24" /> {statusText}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <Button size="sm" onClick={doRestart}>
              <RotateCcw size={14} /> {isOnline ? "Rematch" : "Play Again"}
            </Button>
            <Button size="sm" variant="secondary" onClick={onBack}>Exit</Button>
          </div>
        </div>
      )}

      {/* Column hover preview indicator */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "clamp(4px, 1vw, 8px)", padding: "0 clamp(8px, 1.5vw, 14px)", maxWidth: 490, width: "100%", height: 22, marginBottom: 4 }} aria-hidden="true">
        {Array.from({ length: C4_COLS }, (_, c) => (
          <div key={c} style={{ display: "grid", placeItems: "center" }}>
            {hoverCol === c && !gameOver && !paused && isMyTurn && (
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: "50%",
                  background: state.turn_symbol === "R" ? "rgba(239,68,68,0.85)" : "rgba(250,204,21,0.85)",
                  boxShadow: "0 0 10px rgba(255,255,255,0.45)",
                }}
              />
            )}
          </div>
        ))}
      </div>

      <div style={{ position: "relative", maxWidth: 490, width: "100%" }}>
        <div
          className="vn-c4-board"
          role="grid"
          aria-label="Connect Four board"
          style={{ opacity: paused ? 0.35 : 1 }}
          onMouseLeave={() => setHoverCol(null)}
        >
          {state.board.map((row, r) =>
            row.map((cell, c) => (
              <button
                key={`${r}-${c}`}
                type="button"
                className={`vn-c4-cell${cell ? ` disc-${cell}` : ""}${winningSet.has(`${r}-${c}`) ? " winner" : ""}`}
                aria-label={`Row ${r + 1}, Column ${c + 1}${cell ? ` ${cell === "R" ? "Red" : "Yellow"}` : ""}`}
                onMouseEnter={() => setHoverCol(c)}
                onClick={() => dropInColumn(c)}
              />
            ))
          )}
        </div>

        {paused && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
            <Button size="sm" onClick={() => setPaused(false)}>
              <Play size={14} /> Resume Game
            </Button>
          </div>
        )}

        {countdown !== null && countdown > 0 && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(5,8,18,0.55)", borderRadius: 16 }}>
            <span style={{ fontSize: 56, fontWeight: 900, color: "#facc15", textShadow: "0 4px 20px rgba(0,0,0,0.75)" }}>{countdown}</span>
          </div>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <small style={{ color: "var(--text-muted)" }}>Moves: {(state.move_history || []).length}</small>
        <Button size="sm" onClick={handleRestartClick}>
          <RotateCcw size={14} /> {isOnline ? "Rematch" : "Restart"}
        </Button>
      </div>

      <ConfirmDialog
        open={restartConfirmOpen}
        title="Restart Connect Four?"
        message="This will clear the current board and start a new round."
        confirmLabel="Restart"
        onConfirm={() => {
          setRestartConfirmOpen(false);
          doRestart();
        }}
        onCancel={() => setRestartConfirmOpen(false)}
      />

      <ConfirmDialog
        open={exitConfirmOpen}
        title="Leave active Connect Four match?"
        message="Your current board progress will be lost if you return to the Game Zone."
        confirmLabel="Leave Game"
        danger
        onConfirm={() => {
          setExitConfirmOpen(false);
          onBack?.();
        }}
        onCancel={() => setExitConfirmOpen(false)}
      />
    </div>
  );
}
