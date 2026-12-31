import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Dices,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import GameSettingsModal from "./GameSettingsModal";
import {
  SL_COLORS,
  SL_LADDERS,
  SL_SNAKES,
  applyLocalSnakeLadderRoll,
  buildSerpentineCells,
  cellToPercentCenter,
  createSnakeLadderState,
} from "../../utils/snakeLadderEngine";
import {
  isGameSoundMuted,
  pauseGameMusic,
  playGameSound,
  resumeGameMusic,
  setGameSoundMuted,
  startGameMusic,
  stopGameMusic,
} from "../../utils/gameSound";

export default function SnakeLadderGame({
  mode = "local", // "local" | "online"
  session = null,
  currentUserId = null,
  onMove = null,
  onRematch = null,
  onBack = null,
}) {
  const [playerCount, setPlayerCount] = useState(2);
  const localPlayers = useMemo(
    () =>
      Array.from({ length: playerCount }, (_, i) => ({
        id: i + 1,
        full_name: `Player ${i + 1}`,
        symbol: SL_COLORS[i],
      })),
    [playerCount]
  );

  const [localState, setLocalState] = useState(() => createSnakeLadderState(localPlayers));
  const [localTurnIdx, setLocalTurnIdx] = useState(0);
  const [rolling, setRolling] = useState(false);
  const [paused, setPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [muted, setMuted] = useState(() => isGameSoundMuted());

  const isOnline = mode === "online" && Boolean(session);
  const players = isOnline ? session.players : localPlayers;
  const state = isOnline ? session.state : localState;
  const gameOver = isOnline ? session.status === "finished" : state.winner !== null;
  const hasMoves = (state.move_history || []).length > 0;
  const activePlayer = isOnline
    ? players.find((p) => p.id === session.turn_user_id) || players[0]
    : players[localTurnIdx % players.length];
  const isMyTurn = isOnline ? session.turn_user_id === currentUserId && session.status === "active" : true;

  const cells = useMemo(() => buildSerpentineCells(), []);

  useEffect(() => {
    startGameMusic("snake-ladder", currentUserId);
    return () => {
      stopGameMusic();
    };
  }, [currentUserId]);

  useEffect(() => {
    if (paused) pauseGameMusic();
    else resumeGameMusic(currentUserId);
  }, [paused, currentUserId]);

  const handleRoll = () => {
    if (gameOver || rolling || paused || !isMyTurn) return;
    setRolling(true);
    playGameSound("dice");

    setTimeout(() => {
      setRolling(false);
      if (isOnline) {
        onMove?.({ action: "roll" });
        return;
      }
      const next = applyLocalSnakeLadderRoll(localState, activePlayer);
      setLocalState(next);
      if (next.winner !== null) playGameSound("win");
      else if (next.last_event?.type === "ladder") playGameSound("ladder");
      else if (next.last_event?.type === "snake") playGameSound("snake");
      else playGameSound("move");
      if (next.winner === null) {
        setLocalTurnIdx((i) => (i + 1) % players.length);
      }
    }, 340);
  };

  const handleRestart = (nextCount = playerCount) => {
    if (isOnline) {
      onRematch?.();
      return;
    }
    const nextPlayers = Array.from({ length: nextCount }, (_, i) => ({
      id: i + 1,
      full_name: `Player ${i + 1}`,
      symbol: SL_COLORS[i],
    }));
    setPlayerCount(nextCount);
    setLocalState(createSnakeLadderState(nextPlayers));
    setLocalTurnIdx(0);
    setPaused(false);
  };

  const handleExitClick = () => {
    if (hasMoves && !gameOver) {
      setExitConfirmOpen(true);
      return;
    }
    onBack?.();
  };

  const winnerPlayer = state.winner !== null ? players.find((p) => p.id === state.winner) : null;
  const lastEvent = state.last_event;

  return (
    <div
      className="vn-card"
      style={{
        padding: 20,
        background:
          "radial-gradient(circle at 8% 12%, rgba(16,185,129,0.12), transparent 44%), radial-gradient(circle at 92% 88%, rgba(245,158,11,0.1), transparent 44%), var(--bg-surface)",
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, display: "flex", alignItems: "center", gap: 8 }}>
            <Dices size={18} color="#10b981" /> Snake &amp; Ladder {isOnline ? `· Room ${session.game_id}` : ""}
          </h2>
          <small style={{ color: "var(--text-secondary)", fontWeight: 600 }}>
            {paused
              ? "Game Paused"
              : winnerPlayer
                ? `${winnerPlayer.full_name} reached 100 and won!`
                : isOnline && session.status === "waiting"
                  ? "Waiting for players to join…"
                  : `${activePlayer?.full_name}'s turn`}
          </small>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="vn-icon-btn"
            aria-label="Audio settings"
            title="Audio Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} />
          </button>
          <button
            type="button"
            className="vn-icon-btn"
            aria-label={muted ? "Unmute game sounds" : "Mute game sounds"}
            onClick={() => setMuted(setGameSoundMuted(!muted))}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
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

      {!isOnline && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Players:</span>
            {[2, 3, 4].map((n) => (
              <Button key={n} size="sm" variant={playerCount === n ? "primary" : "secondary"} onClick={() => handleRestart(n)}>
                {n}P
              </Button>
            ))}
          </div>
          <small style={{ color: "var(--text-muted)" }}>
            <span style={{ color: "#34d399" }}>━ Ladders ({Object.keys(SL_LADDERS).length})</span>
            {" · "}
            <span style={{ color: "#f87171" }}>━ Snakes ({Object.keys(SL_SNAKES).length})</span>
          </small>
        </div>
      )}

      {winnerPlayer && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, padding: 14, marginBottom: 14, borderRadius: 14, background: "linear-gradient(135deg, rgba(16,185,129,0.22), rgba(245,158,11,0.18))", border: "1px solid rgba(16,185,129,0.45)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 15, fontWeight: 700 }}>
            <Trophy size={20} color="#fbbf24" /> {winnerPlayer.full_name} reached 100 in {state.move_history?.length || 0} rolls!
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <Button size="sm" onClick={() => handleRestart(playerCount)}>
              <RotateCcw size={14} /> {isOnline ? "Rematch" : "Play Again"}
            </Button>
            <Button size="sm" variant="secondary" onClick={onBack}>Exit</Button>
          </div>
        </div>
      )}

      <div className="vn-chess-layout">
        <div className="vn-sl-board-wrap" style={{ opacity: paused ? 0.35 : 1 }}>
          <div className="vn-sl-grid" aria-label="Snake and Ladder board">
            {cells.map((num, idx) => {
              const row = Math.floor(idx / 10);
              const isEven = (row + idx) % 2 === 0;
              return (
                <div key={num} className={`vn-sl-cell ${num === 100 ? "goal" : isEven ? "even" : "odd"}`}>
                  {num === 100 ? "★100" : num}
                </div>
              );
            })}
          </div>

          <svg className="vn-sl-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {/* Curved emerald ladders */}
            {Object.entries(SL_LADDERS).map(([from, to]) => {
              const a = cellToPercentCenter(Number(from));
              const b = cellToPercentCenter(Number(to));
              return (
                <g key={`l-${from}`}>
                  <line x1={a.x - 0.8} y1={a.y} x2={b.x - 0.8} y2={b.y} stroke="#10b981" strokeWidth="0.9" opacity="0.82" />
                  <line x1={a.x + 0.8} y1={a.y} x2={b.x + 0.8} y2={b.y} stroke="#34d399" strokeWidth="0.9" opacity="0.82" />
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#a7f3d0" strokeWidth="1.6" strokeDasharray="0.45 2.4" opacity="0.85" />
                </g>
              );
            })}
            {/* Curved crimson snakes */}
            {Object.entries(SL_SNAKES).map(([from, to]) => {
              const a = cellToPercentCenter(Number(from));
              const b = cellToPercentCenter(Number(to));
              const midX = (a.x + b.x) / 2 + (Number(from) % 2 === 0 ? 6 : -6);
              const midY = (a.y + b.y) / 2;
              return (
                <g key={`s-${from}`}>
                  <path
                    d={`M ${a.x} ${a.y} Q ${midX} ${midY} ${b.x} ${b.y}`}
                    fill="none"
                    stroke="rgba(239,68,68,0.78)"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                  <circle cx={a.x} cy={a.y} r="1.5" fill="#ef4444" stroke="#fee2e2" strokeWidth="0.4" />
                </g>
              );
            })}
          </svg>

          <div className="vn-sl-tokens">
            {players.map((p, idx) => {
              const pos = Number(state.positions?.[String(p.id)] || 1);
              const center = cellToPercentCenter(pos);
              const offsetX = ((idx % 2) - 0.5) * 2.4;
              const offsetY = (Math.floor(idx / 2) - 0.5) * 2.4;
              return (
                <div
                  key={p.id}
                  className="vn-sl-token"
                  title={`${p.full_name} (cell ${pos})`}
                  style={{
                    left: `${center.x + offsetX}%`,
                    top: `${center.y + offsetY}%`,
                    background: p.symbol || SL_COLORS[idx % SL_COLORS.length],
                  }}
                >
                  {idx + 1}
                </div>
              );
            })}
          </div>
          {paused && (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
              <Button size="sm" onClick={() => setPaused(false)}>
                <Play size={14} /> Resume Game
              </Button>
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, padding: 14, borderRadius: 12, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)" }}>
            <div className={`vn-dice-face${rolling ? " rolling" : ""}`} aria-live="polite">
              {state.last_roll || "🎲"}
            </div>
            <div style={{ display: "grid", gap: 6 }}>
              <Button size="sm" disabled={gameOver || rolling || paused || !isMyTurn} onClick={handleRoll}>
                <Dices size={14} /> {rolling ? "Rolling…" : "Roll Dice"}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => handleRestart(playerCount)}>
                <RotateCcw size={14} /> {isOnline ? "Rematch" : "Restart"}
              </Button>
            </div>
          </div>

          {lastEvent && (
            <div
              role="status"
              style={{
                padding: "8px 12px",
                borderRadius: 10,
                fontSize: 12.5,
                fontWeight: 600,
                background:
                  lastEvent.type === "ladder"
                    ? "rgba(16,185,129,0.18)"
                    : lastEvent.type === "snake"
                      ? "rgba(239,68,68,0.18)"
                      : "rgba(139,92,246,0.14)",
                border:
                  lastEvent.type === "ladder"
                    ? "1px solid rgba(16,185,129,0.45)"
                    : lastEvent.type === "snake"
                      ? "1px solid rgba(239,68,68,0.45)"
                      : "1px solid var(--border-subtle)",
              }}
            >
              {lastEvent.type === "ladder"
                ? `Climbed ladder! Rolled ${lastEvent.dice}: jumped to cell ${lastEvent.to}`
                : lastEvent.type === "snake"
                  ? `Snake slide! Rolled ${lastEvent.dice}: dropped to cell ${lastEvent.to}`
                  : lastEvent.type === "overshoot"
                    ? `Overshoot! Need exact roll to reach 100 (stayed on ${lastEvent.to})`
                    : `Rolled ${lastEvent.dice}: moved ${lastEvent.from} → ${lastEvent.to}`}
            </div>
          )}

          <div style={{ display: "grid", gap: 6 }}>
            {players.map((p, idx) => (
              <div
                key={p.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: 10,
                  background: "var(--bg-surface-alt)",
                  border: activePlayer?.id === p.id && !gameOver ? `2px solid ${p.symbol || SL_COLORS[idx]}` : "1px solid var(--border-subtle)",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                  <span style={{ width: 14, height: 14, borderRadius: "50%", background: p.symbol || SL_COLORS[idx], display: "inline-block" }} />
                  {p.full_name}
                </span>
                <strong>Cell {state.positions?.[String(p.id)] || 1}</strong>
              </div>
            ))}
          </div>

          <div style={{ padding: 12, borderRadius: 12, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)", maxHeight: 180, overflowY: "auto", display: "grid", gap: 4 }}>
            <strong style={{ fontSize: 12.5 }}>Recent Rolls</strong>
            {(state.move_history || []).length === 0 ? (
              <small style={{ color: "var(--text-muted)" }}>Roll the dice to begin.</small>
            ) : (
              [...(state.move_history || [])].reverse().slice(0, 12).map((h, i) => (
                <small key={i} style={{ color: "var(--text-secondary)" }}>
                  <strong>{h.player_name}</strong> rolled <strong>{h.dice}</strong>: {h.from} → {h.to}
                  {h.event === "ladder" ? " (ladder)" : h.event === "snake" ? " (snake)" : h.event === "overshoot" ? " (overshoot)" : ""}
                </small>
              ))
            )}
          </div>
        </div>
      </div>

      <GameSettingsModal
        open={settingsOpen}
        gameId="snake-ladder"
        userId={currentUserId}
        onClose={() => {
          setSettingsOpen(false);
          startGameMusic("snake-ladder", currentUserId);
        }}
      />

      <ConfirmDialog
        open={exitConfirmOpen}
        title="Leave active Snake & Ladder match?"
        message="Your current board positions will be lost if you return to the Game Zone."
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
