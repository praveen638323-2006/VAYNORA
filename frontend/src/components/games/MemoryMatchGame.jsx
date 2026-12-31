import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Brain,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import GameSettingsModal from "./GameSettingsModal";
import {
  MEMORY_DIFFICULTIES,
  MEMORY_SYMBOL_META,
  calculateMemoryScore,
  createMemoryDeck,
  readMemoryBestScore,
  saveMemoryBestScore,
} from "../../utils/memoryMatchEngine";
import {
  isGameSoundMuted,
  pauseGameMusic,
  playGameSound,
  resumeGameMusic,
  setGameSoundMuted,
  startGameMusic,
  stopGameMusic,
} from "../../utils/gameSound";

export default function MemoryMatchGame({
  mode = "solo", // "solo" | "local" | "online"
  session = null,
  currentUserId = null,
  onMove = null,
  onRematch = null,
  onBack = null,
}) {
  const [difficulty, setDifficulty] = useState("medium");
  const [playMode, setPlayMode] = useState(mode === "online" ? "online" : mode);
  const [deck, setDeck] = useState(() => createMemoryDeck("medium"));
  const [flipped, setFlipped] = useState([]);
  const [matched, setMatched] = useState([]);
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [combo, setCombo] = useState(0);
  const [paused, setPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [scores, setScores] = useState({ p1: 0, p2: 0 });
  const [localTurn, setLocalTurn] = useState("p1");
  const [bestScore, setBestScore] = useState(() => readMemoryBestScore("medium"));
  const [muted, setMuted] = useState(() => isGameSoundMuted());
  const lockRef = useRef(false);
  const recordedRef = useRef(false);

  const isOnline = mode === "online" && Boolean(session);
  const cfg = MEMORY_DIFFICULTIES[isOnline ? session.state?.difficulty || "medium" : difficulty] || MEMORY_DIFFICULTIES.medium;
  const activeDeck = isOnline ? session.state?.cards || [] : deck;
  const activeMatched = isOnline ? session.state?.matched || [] : matched;
  const activeFlipped = isOnline
    ? [...(session.state?.flipped || []), ...(session.state?.pending_hide || [])]
    : flipped;

  const isComplete = isOnline
    ? session.status === "finished"
    : matched.length === deck.length && deck.length > 0;

  useEffect(() => {
    startGameMusic("memory-match", currentUserId);
    return () => {
      stopGameMusic();
    };
  }, [currentUserId]);

  useEffect(() => {
    if (paused) pauseGameMusic();
    else resumeGameMusic(currentUserId);
  }, [paused, currentUserId]);

  useEffect(() => {
    if (isOnline || isComplete || paused || moves === 0) return undefined;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [isOnline, isComplete, paused, moves]);

  useEffect(() => {
    if (isOnline || !isComplete || recordedRef.current) return;
    recordedRef.current = true;
    const finalScore = calculateMemoryScore({ pairs: cfg.pairs, moves, elapsedSeconds: elapsed });
    if (playMode === "solo") {
      const updated = saveMemoryBestScore(difficulty, finalScore);
      setTimeout(() => setBestScore(updated), 0);
      API.post("/games/solo-result", {
        game_type: "memory-match",
        moves,
        duration_seconds: Math.max(1, elapsed),
        score: finalScore,
        difficulty,
      }).catch(() => {});
    }
    playGameSound("win");
  }, [isOnline, isComplete, cfg.pairs, moves, elapsed, playMode, difficulty]);

  const resetLocal = (nextDiff = difficulty, nextMode = playMode) => {
    recordedRef.current = false;
    lockRef.current = false;
    setDifficulty(nextDiff);
    setPlayMode(nextMode);
    setDeck(createMemoryDeck(nextDiff));
    setFlipped([]);
    setMatched([]);
    setMoves(0);
    setElapsed(0);
    setCombo(0);
    setPaused(false);
    setScores({ p1: 0, p2: 0 });
    setLocalTurn("p1");
    setBestScore(readMemoryBestScore(nextDiff));
  };

  const handleCardClick = (idx) => {
    if (isComplete || paused) return;
    if (isOnline) {
      if (session.turn_user_id !== currentUserId || session.status !== "active") return;
      if (activeMatched.includes(idx) || (session.state?.flipped || []).includes(idx)) return;
      playGameSound("flip");
      onMove?.({ card_index: idx });
      return;
    }
    if (lockRef.current || matched.includes(idx) || flipped.includes(idx)) return;
    playGameSound("flip");
    const nextFlipped = [...flipped, idx];
    setFlipped(nextFlipped);

    if (nextFlipped.length === 2) {
      lockRef.current = true;
      setMoves((m) => m + 1);
      const [a, b] = nextFlipped;
      if (deck[a] === deck[b]) {
        setTimeout(() => {
          setMatched((prev) => [...prev, a, b]);
          setScores((prev) => ({ ...prev, [localTurn]: prev[localTurn] + 1 }));
          setCombo((c) => c + 1);
          setFlipped([]);
          lockRef.current = false;
          playGameSound("match");
        }, 260);
      } else {
        setTimeout(() => {
          setFlipped([]);
          setCombo(0);
          if (playMode === "local") {
            setLocalTurn((t) => (t === "p1" ? "p2" : "p1"));
          }
          lockRef.current = false;
        }, 720);
      }
    }
  };

  const handleExitClick = () => {
    if (!isComplete && moves > 0) {
      setExitConfirmOpen(true);
      return;
    }
    onBack?.();
  };

  const liveScore = calculateMemoryScore({ pairs: cfg.pairs, moves, elapsedSeconds: elapsed });

  return (
    <div
      className="vn-card"
      style={{
        padding: 20,
        maxWidth: 660,
        background:
          "radial-gradient(circle at 12% 14%, rgba(192,132,252,0.14), transparent 45%), radial-gradient(circle at 90% 88%, rgba(244,114,182,0.12), transparent 45%), var(--bg-surface)",
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, display: "flex", alignItems: "center", gap: 8 }}>
            <Brain size={18} color="#c084fc" /> Memory Match {isOnline ? `· Room ${session.game_id}` : ""}
          </h2>
          <small style={{ color: "var(--text-secondary)", fontWeight: 600 }}>
            {paused
              ? "Game Paused"
              : isOnline
                ? session.status === "finished"
                  ? "Match finished!"
                  : `Moves: ${session.state?.moves || 0}`
                : `Moves: ${moves} · Time: ${elapsed}s · Score: ${liveScore}${playMode === "solo" && bestScore > 0 ? ` · Best: ${bestScore}` : ""}`}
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
          {!isOnline && !isComplete && (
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
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button size="sm" variant={playMode === "solo" ? "primary" : "secondary"} onClick={() => resetLocal(difficulty, "solo")}>Solo</Button>
            <Button size="sm" variant={playMode === "local" ? "primary" : "secondary"} onClick={() => resetLocal(difficulty, "local")}>Local 2P</Button>
            <select
              className="vn-auth-input"
              value={difficulty}
              onChange={(e) => resetLocal(e.target.value, playMode)}
              style={{ width: "auto", padding: "5px 8px", fontSize: 12.5 }}
            >
              {Object.values(MEMORY_DIFFICULTIES).map((d) => (
                <option key={d.id} value={d.id}>{d.label}</option>
              ))}
            </select>
          </div>
          {combo >= 2 && !isComplete && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5, fontWeight: 700, color: "#fbbf24" }}>
              <Flame size={15} /> {combo}× Streak!
            </span>
          )}
          {playMode === "local" && (
            <small style={{ color: "var(--brand-soft)", fontWeight: 600 }}>
              Turn: {localTurn === "p1" ? "P1" : "P2"} · Score {scores.p1}–{scores.p2}
            </small>
          )}
        </div>
      )}

      {isComplete && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, padding: 14, marginBottom: 12, borderRadius: 14, background: "linear-gradient(135deg, rgba(16,185,129,0.22), rgba(192,132,252,0.18))", border: "1px solid rgba(16,185,129,0.45)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 14.5, fontWeight: 700 }}>
            <Trophy size={20} color="#fbbf24" />
            {playMode === "local"
              ? scores.p1 === scores.p2
                ? `Tie game! ${scores.p1}–${scores.p2}`
                : `${scores.p1 > scores.p2 ? "Player 1" : "Player 2"} wins (${scores.p1}–${scores.p2})!`
              : isOnline
                ? "Online match completed!"
                : `Completed in ${moves} moves (${elapsed}s) · Score ${liveScore}!`}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <Button size="sm" onClick={() => (isOnline ? onRematch?.() : resetLocal(difficulty, playMode))}>
              <RotateCcw size={14} /> {isOnline ? "Rematch" : "Play Again"}
            </Button>
            <Button size="sm" variant="secondary" onClick={onBack}>Exit</Button>
          </div>
        </div>
      )}

      <div style={{ position: "relative" }}>
        <div
          className="vn-mem-grid"
          style={{ gridTemplateColumns: `repeat(${cfg.cols}, 1fr)`, opacity: paused ? 0.18 : 1 }}
          aria-label="Memory Match grid"
        >
          {activeDeck.map((symbol, idx) => {
            const isMatched = activeMatched.includes(idx);
            const isRevealed = !paused && (isMatched || activeFlipped.includes(idx));
            const meta = symbol ? MEMORY_SYMBOL_META[symbol] || { emoji: "✨", color: "#fff" } : null;
            return (
              <button
                key={idx}
                type="button"
                className={`vn-mem-card${isRevealed ? " revealed" : ""}${isMatched ? " matched" : ""}`}
                aria-label={isRevealed && symbol ? symbol : `Hidden card ${idx + 1}`}
                onClick={() => handleCardClick(idx)}
              >
                <div className="vn-mem-inner">
                  <div className="vn-mem-face vn-mem-back">?</div>
                  <div className="vn-mem-face vn-mem-front" style={{ color: meta?.color }}>
                    {meta?.emoji || ""}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
        {paused && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
            <Button size="sm" onClick={() => setPaused(false)}>
              <Play size={14} /> Resume Memory Match
            </Button>
          </div>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
        <Button size="sm" onClick={() => (isOnline ? onRematch?.() : resetLocal(difficulty, playMode))}>
          <RotateCcw size={14} /> {isOnline ? "Rematch" : "Restart"}
        </Button>
      </div>

      <GameSettingsModal
        open={settingsOpen}
        gameId="memory-match"
        userId={currentUserId}
        onClose={() => {
          setSettingsOpen(false);
          startGameMusic("memory-match", currentUserId);
        }}
      />

      <ConfirmDialog
        open={exitConfirmOpen}
        title="Leave active Memory Match game?"
        message="Your current timer and matched pairs will be lost if you return to the Game Zone."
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
