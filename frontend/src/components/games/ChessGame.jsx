import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Crown,
  Flag,
  Handshake,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import ChessPieceSvg from "./ChessPieces";
import ChessReviewPanel from "./ChessReviewPanel";
import GameSettingsModal from "./GameSettingsModal";
import { getResultHeadline } from "../../utils/chessPgn";
import {
  readGameAppearance,
  saveGameAppearance,
} from "../../utils/gameThemes";
import {
  FILES,
  PIECE_UNICODE,
  applyLocalChessMove,
  createInitialChessState,
  getLegalMovesForSquare,
  pieceColor,
} from "../../utils/chessEngine";
import {
  getGameSoundVolume,
  isGameSoundMuted,
  pauseGameMusic,
  playGameSound,
  resumeGameMusic,
  setGameSoundMuted,
  setGameSoundVolume,
  startGameMusic,
  stopGameMusic,
} from "../../utils/gameSound";

function fmtClock(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ChessGame({
  mode = "local", // "local" | "online"
  session = null,
  currentUserId = null,
  onMove = null,
  onRematch = null,
  onBack = null,
}) {
  const [localState, setLocalState] = useState(() => createInitialChessState());
  const [undoStack, setUndoStack] = useState([]);
  const [positionSnapshots, setPositionSnapshots] = useState(() => [createInitialChessState()]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [resignConfirmOpen, setResignConfirmOpen] = useState(false);
  const [startedAtMs, setStartedAtMs] = useState(0);
  const [endedAtMs, setEndedAtMs] = useState(0);
  const [selected, setSelected] = useState(null); // [r, c]
  const [promoPending, setPromoPending] = useState(null);
  const [localNotice, setLocalNotice] = useState("");
  const [muted, setMuted] = useState(() => isGameSoundMuted());
  const [volume, setVolume] = useState(() => getGameSoundVolume());
  const [paused, setPaused] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [autoRotate, setAutoRotate] = useState(() => {
    try {
      const saved = localStorage.getItem(`vaynora_chess_autorotate:${currentUserId || "anon"}`);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const [manualFlipped, setManualFlipped] = useState(false);
  const [appearance, setAppearance] = useState(() =>
    readGameAppearance(currentUserId, "chess")
  );
  const [localClock, setLocalClock] = useState({ w: 10 * 60 * 1000, b: 10 * 60 * 1000 });

  // Unified background music lifecycle
  useEffect(() => {
    startGameMusic("chess", currentUserId);
    return () => {
      stopGameMusic();
    };
  }, [currentUserId]);

  useEffect(() => {
    if (paused) pauseGameMusic();
    else resumeGameMusic(currentUserId);
  }, [paused, currentUserId]);

  const isOnline = mode === "online" && Boolean(session);
  const state = isOnline ? session.state : localState;
  const myPlayer = isOnline ? session.players?.find((p) => p.id === currentUserId) : null;
  const myColor = isOnline ? myPlayer?.symbol || "w" : null;
  const isMyTurn = isOnline ? session.turn_user_id === currentUserId && session.status === "active" : true;
  const gameOver = isOnline ? session.status === "finished" : Boolean(state?.checkmate || state?.stalemate || state?.draw);
  const hasMoves = (state?.move_history || []).length > 0;

  useEffect(() => {
    if (isOnline || gameOver || paused || !hasMoves) return undefined;
    const t = setInterval(() => {
      setEndedAtMs((s) => s + 1000);
      setLocalClock((prev) => {
        const key = state.turn;
        const nextVal = Math.max(0, prev[key] - 1000);
        return { ...prev, [key]: nextVal };
      });
    }, 1000);
    return () => clearInterval(t);
  }, [isOnline, gameOver, paused, hasMoves, state.turn]);

  const legalTargets = useMemo(() => {
    if (!selected || !state?.board) return [];
    const [r, c] = selected;
    return getLegalMovesForSquare(state, r, c);
  }, [selected, state]);

  const legalMap = useMemo(() => {
    const map = new Map();
    for (const m of legalTargets) {
      map.set(`${m.row}-${m.col}`, m);
    }
    return map;
  }, [legalTargets]);

  const executeMove = (fr, fc, tr, tc, promotion = null) => {
    setLocalNotice("");
    if (isOnline) {
      onMove?.({ action: "move", from_row: fr, from_col: fc, to_row: tr, to_col: tc, promotion });
      playGameSound("move");
      setSelected(null);
      return;
    }
    const res = applyLocalChessMove(localState, fr, fc, tr, tc, promotion);
    if (res.error) {
      setLocalNotice(res.error);
      playGameSound("error");
      return;
    }
    setUndoStack((prev) => [...prev, localState]);
    setPositionSnapshots((prev) => [...prev, res.state]);
    setLocalState(res.state);
    setSelected(null);
    if (res.state.checkmate || res.state.stalemate || res.state.draw) {
      playGameSound("win");
    } else if (res.captured) {
      playGameSound("capture");
    } else {
      playGameSound("move");
    }
  };

  const handleSquareClick = (r, c) => {
    if (gameOver || paused || !isMyTurn) return;
    const clickedPiece = state.board[r][c];
    const allowedColor = isOnline ? myColor : state.turn;

    if (selected) {
      const [sr, sc] = selected;
      if (sr === r && sc === c) {
        setSelected(null);
        return;
      }
      const targetMove = legalMap.get(`${r}-${c}`);
      if (targetMove) {
        if (targetMove.promotion) {
          setPromoPending({ fr: sr, fc: sc, tr: r, tc: c });
          return;
        }
        executeMove(sr, sc, r, c);
        return;
      }
    }

    if (clickedPiece && pieceColor(clickedPiece) === allowedColor && pieceColor(clickedPiece) === state.turn) {
      setSelected([r, c]);
    } else {
      setSelected(null);
    }
  };

  const handleRestart = () => {
    if (isOnline) {
      setReviewOpen(false);
      onRematch?.();
      return;
    }
    const fresh = createInitialChessState();
    setLocalState(fresh);
    setUndoStack([]);
    setPositionSnapshots([fresh]);
    setReviewOpen(false);
    setResignConfirmOpen(false);
    setStartedAtMs(0);
    setEndedAtMs(0);
    setSelected(null);
    setPromoPending(null);
    setLocalNotice("");
    setPaused(false);
    setLocalClock({ w: 10 * 60 * 1000, b: 10 * 60 * 1000 });
  };

  const handleUndo = () => {
    if (isOnline || gameOver || !undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setLocalState(prev);
    setUndoStack((s) => s.slice(0, -1));
    setPositionSnapshots((snaps) => (snaps.length > 1 ? snaps.slice(0, -1) : snaps));
    setSelected(null);
  };

  const handleConfirmResign = () => {
    setResignConfirmOpen(false);
    if (gameOver) return;
    if (isOnline) {
      onMove?.({ action: "resign" });
      playGameSound("lose");
      return;
    }
    const resigningColor = state.turn;
    const winner = resigningColor === "w" ? "b" : "w";
    setLocalState((prev) => ({
      ...prev,
      winner_color: winner,
      resigned: true,
      resigned_color: resigningColor,
      termination_reason: "resignation",
      checkmate: false,
      stalemate: false,
      draw: false,
    }));
    setResignConfirmOpen(false);
    playGameSound("lose");
  };

  const handleExitClick = () => {
    if (hasMoves && !gameOver) {
      setExitConfirmOpen(true);
      return;
    }
    onBack?.();
  };

  const statusText = useMemo(() => {
    if (isOnline && session.status === "waiting") return "Waiting for opponent to join room…";
    if (paused) return "Game Paused";
    if (state.resigned || state.termination_reason === "resignation" || state.checkmate || state.stalemate || state.draw) {
      return getResultHeadline(state);
    }
    const turnName = state.turn === "w" ? "White" : "Black";
    return `${turnName} to move${state.in_check ? " · CHECK!" : ""}`;
  }, [isOnline, session, state, paused]);

  const toggleAutoRotate = () => {
    setAutoRotate((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(`vaynora_chess_autorotate:${currentUserId || "anon"}`, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const rows = [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = [0, 1, 2, 3, 4, 5, 6, 7];
  const isBoardFlipped = isOnline
    ? manualFlipped
      ? myColor !== "b"
      : myColor === "b"
    : autoRotate
      ? state.turn === "b"
      : manualFlipped;
  const displayRows = isBoardFlipped ? [...rows].reverse() : rows;
  const displayCols = isBoardFlipped ? [...cols].reverse() : cols;

  const whitePlayerName = isOnline
    ? session.players?.find((p) => p.symbol === "w")?.full_name || "White"
    : "White";
  const blackPlayerName = isOnline
    ? session.players?.find((p) => p.symbol === "b")?.full_name || "Black"
    : "Black";

  if (reviewOpen && gameOver) {
    const durationSecs = endedAtMs ? (endedAtMs - startedAtMs) / 1000 : 0;
    return (
      <ChessReviewPanel
        snapshots={isOnline ? [state] : positionSnapshots}
        finalState={state}
        appearance={appearance}
        whiteName={whitePlayerName}
        blackName={blackPlayerName}
        durationSeconds={durationSecs}
        onPlayAgain={handleRestart}
        onCloseReview={() => setReviewOpen(false)}
        onBackToZone={onBack}
      />
    );
  }

  return (
    <div className="vn-card" style={{ padding: 20 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, display: "flex", alignItems: "center", gap: 8 }}>
            <Crown size={18} color="#fbbf24" /> Chess {isOnline ? `· Room ${session.game_id}` : "(Local 2-Player)"}
          </h2>
          <small style={{ color: state.in_check ? "#f87171" : "var(--text-secondary)", fontWeight: 600 }}>
            {statusText}
          </small>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="vn-icon-btn"
            aria-label="Chess theme and audio settings"
            title="Board Themes & Audio"
            onClick={() => setSettingsOpen(true)}
          >
            <Palette size={16} />
          </button>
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

      {localNotice && <div className="vn-inline-error" style={{ marginBottom: 10 }}>{localNotice}</div>}

      {gameOver && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, padding: 14, marginBottom: 14, borderRadius: 14, background: "linear-gradient(135deg, rgba(139,92,246,0.22), rgba(16,185,129,0.18))", border: "1px solid rgba(16,185,129,0.45)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 15, fontWeight: 700 }}>
            <Trophy size={20} color="#fbbf24" /> {statusText}
          </span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="secondary" onClick={() => setReviewOpen(true)}>
              Review Game
            </Button>
            <Button size="sm" onClick={handleRestart}>
              <RotateCcw size={14} /> {isOnline ? "Rematch" : "Play Again"}
            </Button>
            <Button size="sm" variant="secondary" onClick={onBack}>Exit</Button>
          </div>
        </div>
      )}

      {isOnline && state.draw_offer_by && state.draw_offer_by !== currentUserId && !gameOver && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: 10, marginBottom: 12, borderRadius: 10, background: "rgba(139,92,246,0.16)", border: "1px solid rgba(139,92,246,0.4)" }}>
          <span style={{ fontSize: 13 }}>Your opponent offered a draw.</span>
          <div style={{ display: "flex", gap: 6 }}>
            <Button size="sm" onClick={() => onMove?.({ action: "accept_draw" })}>Accept</Button>
            <Button size="sm" variant="secondary" onClick={() => onMove?.({ action: "decline_draw" })}>Decline</Button>
          </div>
        </div>
      )}

      {promoPending && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 10, marginBottom: 12, borderRadius: 10, background: "var(--bg-surface-alt)", border: "1px solid var(--border-strong)" }}>
          <span style={{ fontSize: 13 }}>Promote pawn to:</span>
          {["q", "r", "b", "n"].map((p) => (
            <Button
              key={p}
              size="sm"
              variant="secondary"
              onClick={() => {
                const pending = promoPending;
                setPromoPending(null);
                executeMove(pending.fr, pending.fc, pending.tr, pending.tc, p);
              }}
              aria-label={`Promote to ${p}`}
            >
              <span style={{ width: 22, height: 22, display: "inline-flex" }}>
                <ChessPieceSvg piece={state.turn === "w" ? p.toUpperCase() : p} size="100%" />
              </span>
            </Button>
          ))}
        </div>
      )}

      <div className="vn-chess-layout">
        <div style={{ position: "relative" }}>
          <div className="vn-chess-board" role="grid" aria-label="Chessboard" style={{ opacity: paused ? 0.35 : 1 }}>
            {displayRows.map((r, rowIdx) =>
              displayCols.map((c, colIdx) => {
                const piece = state.board[r][c];
                const isLight = (r + c) % 2 === 0;
                const isSelected = selected && selected[0] === r && selected[1] === c;
                const isLast =
                  state.last_move &&
                  ((state.last_move.from[0] === r && state.last_move.from[1] === c) ||
                    (state.last_move.to[0] === r && state.last_move.to[1] === c));
                const isLegalTarget = legalMap.has(`${r}-${c}`);
                const isKingCheck =
                  state.in_check &&
                  ((state.turn === "w" && piece === "K") || (state.turn === "b" && piece === "k"));
                const rankLabel = colIdx === 0 ? String(8 - r) : null;
                const fileLabel = rowIdx === 7 ? FILES[c] : null;
                const sqBg = isKingCheck
                  ? appearance.check
                  : isSelected
                    ? appearance.selected
                    : isLight
                      ? appearance.light
                      : appearance.dark;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    role="gridcell"
                    aria-label={`${FILES[c]}${8 - r}${piece ? ` ${PIECE_UNICODE[piece]}` : ""}`}
                    className={`vn-chess-sq ${isLight ? "light" : "dark"}${isSelected ? " selected" : ""}${isLast ? " last-move" : ""}${isKingCheck ? " in-check" : ""}`}
                    style={{
                      background: sqBg,
                      boxShadow: isLast
                        ? `inset 0 0 0 3px ${appearance.lastMove}`
                        : isSelected
                          ? `inset 0 0 0 3px ${appearance.selected}`
                          : undefined,
                    }}
                    onClick={() => handleSquareClick(r, c)}
                  >
                    {rankLabel && (
                      <span style={{ position: "absolute", top: 2, left: 3, fontSize: 9.5, fontWeight: 700, opacity: 0.72, pointerEvents: "none", color: isLight ? "#1e293b" : "#f8fafc" }}>
                        {rankLabel}
                      </span>
                    )}
                    {fileLabel && (
                      <span style={{ position: "absolute", bottom: 2, right: 3, fontSize: 9.5, fontWeight: 700, opacity: 0.72, pointerEvents: "none", color: isLight ? "#1e293b" : "#f8fafc" }}>
                        {fileLabel}
                      </span>
                    )}
                    {piece && <ChessPieceSvg piece={piece} pieceStyle={appearance.pieceStyle} size="86%" />}
                    {isLegalTarget && (
                      <span
                        className={`vn-chess-dot${piece ? " capture" : ""}`}
                        style={
                          piece
                            ? { borderColor: appearance.legal }
                            : { background: appearance.legal }
                        }
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
          {paused && (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", borderRadius: 12 }}>
              <Button size="sm" onClick={() => setPaused(false)}>
                <Play size={14} /> Resume Chess
              </Button>
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div style={{ padding: 10, borderRadius: 12, background: "var(--bg-surface-alt)", border: state.turn === "w" && !gameOver ? "2px solid var(--brand)" : "1px solid var(--border-subtle)" }}>
              <small style={{ color: "var(--text-muted)", display: "block" }}>♙ {whitePlayerName}</small>
              <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{fmtClock(isOnline ? state.white_ms : localClock.w)}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 2, minHeight: 18, marginTop: 4 }}>
                {(state.captured?.w || []).map((p, idx) => (
                  <span key={idx} style={{ width: 16, height: 16, display: "inline-flex" }}>
                    <ChessPieceSvg piece={p} size="100%" />
                  </span>
                ))}
              </div>
            </div>
            <div style={{ padding: 10, borderRadius: 12, background: "var(--bg-surface-alt)", border: state.turn === "b" && !gameOver ? "2px solid var(--brand)" : "1px solid var(--border-subtle)" }}>
              <small style={{ color: "var(--text-muted)", display: "block" }}>♟ {blackPlayerName}</small>
              <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{fmtClock(isOnline ? state.black_ms : localClock.b)}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 2, minHeight: 18, marginTop: 4 }}>
                {(state.captured?.b || []).map((p, idx) => (
                  <span key={idx} style={{ width: 16, height: 16, display: "inline-flex" }}>
                    <ChessPieceSvg piece={p} size="100%" />
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {!isOnline && (
              <Button
                size="sm"
                variant={autoRotate ? "primary" : "secondary"}
                onClick={toggleAutoRotate}
                title="Automatically rotate board to the active player's side after every move"
              >
                Auto Rotate: {autoRotate ? "ON" : "OFF"}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setManualFlipped((f) => !f)}
              title="Flip board orientation"
            >
              Flip Board
            </Button>
            {!isOnline && (
              <Button size="sm" variant="secondary" disabled={!undoStack.length || gameOver} onClick={handleUndo}>
                <Undo2 size={14} /> Undo
              </Button>
            )}
            {isOnline && !gameOver && (
              <Button size="sm" variant="secondary" onClick={() => onMove?.({ action: "offer_draw" })}>
                <Handshake size={14} /> Offer Draw
              </Button>
            )}
            {!gameOver && (
              <Button size="sm" variant="secondary" onClick={() => setResignConfirmOpen(true)}>
                <Flag size={14} /> Resign
              </Button>
            )}
            <Button size="sm" onClick={handleRestart}>
              <RotateCcw size={14} /> {isOnline ? "Rematch" : "Restart"}
            </Button>
          </div>

          <div style={{ padding: 12, borderRadius: 12, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)", maxHeight: 220, overflowY: "auto" }}>
            <strong style={{ fontSize: 12.5, display: "block", marginBottom: 6 }}>Move History</strong>
            {(state.move_history || []).length === 0 ? (
              <small style={{ color: "var(--text-muted)" }}>No moves yet.</small>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 12 }}>
                {(state.move_history || []).map((m, idx) => (
                  <span key={idx} style={{ padding: "2px 6px", borderRadius: 6, background: "rgba(255,255,255,0.06)" }}>
                    {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ""}{m}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <GameSettingsModal
        open={settingsOpen}
        gameId="chess"
        userId={currentUserId}
        appearance={appearance}
        onAppearanceChange={(next) => {
          const saved = saveGameAppearance(currentUserId, "chess", next);
          setAppearance(saved);
          startGameMusic("chess", currentUserId);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <ConfirmDialog
        open={resignConfirmOpen}
        title="Are you sure you want to resign?"
        message={`${state.turn === "w" ? "White" : "Black"} will forfeit this match and the opponent will be declared the winner.`}
        confirmLabel="Confirm Resignation"
        danger
        onConfirm={handleConfirmResign}
        onCancel={() => setResignConfirmOpen(false)}
      />

      <ConfirmDialog
        open={exitConfirmOpen}
        title="Leave active Chess match?"
        message="Your current game progress will be lost if you return to the Game Zone."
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
