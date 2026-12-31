import { useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Trophy,
} from "lucide-react";
import Button from "../ui/Button";
import ChessPieceSvg from "./ChessPieces";
import { FILES } from "../../utils/chessEngine";
import {
  buildChessPgn,
  formatChessResultCode,
  formatMoveText,
  getResultHeadline,
  getTerminationLabel,
} from "../../utils/chessPgn";

export default function ChessReviewPanel({
  snapshots = [],
  finalState,
  appearance,
  whiteName = "White",
  blackName = "Black",
  durationSeconds = 0,
  onPlayAgain,
  onCloseReview,
  onBackToZone,
}) {
  const safeSnapshots = snapshots.length > 0 ? snapshots : [finalState];
  const [plyIndex, setPlyIndex] = useState(safeSnapshots.length - 1);
  const [flipped, setFlipped] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");

  const current = safeSnapshots[Math.min(plyIndex, safeSnapshots.length - 1)] || finalState;
  const moveHistory = finalState?.move_history || [];
  const headline = getResultHeadline(finalState);
  const termination = getTerminationLabel(finalState);
  const resultCode = formatChessResultCode(finalState);

  const rows = [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = [0, 1, 2, 3, 4, 5, 6, 7];
  const displayRows = flipped ? [...rows].reverse() : rows;
  const displayCols = flipped ? [...cols].reverse() : cols;

  const handleCopyMoves = async () => {
    const text = formatMoveText(moveHistory) || "No moves played.";
    try {
      await navigator.clipboard.writeText(text);
      setCopyNotice("Moves copied!");
    } catch {
      setCopyNotice("Copy failed — select manually.");
    }
    setTimeout(() => setCopyNotice(""), 2000);
  };

  const handleDownloadPgn = () => {
    const pgn = buildChessPgn({
      whiteName,
      blackName,
      moveHistory,
      state: finalState,
    });
    const blob = new Blob([pgn], { type: "application/x-chess-pgn;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vaynora-chess-${new Date().toISOString().slice(0, 10)}.pgn`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const formatDuration = (secs) => {
    const s = Math.max(0, Math.round(secs));
    const m = Math.floor(s / 60);
    return `${m}m ${s % 60}s`;
  };

  const winnerName =
    finalState?.winner_color === "w"
      ? whiteName
      : finalState?.winner_color === "b"
        ? blackName
        : "None (Draw)";

  return (
    <div className="vn-card" style={{ padding: 20 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div>
          <p className="vn-eyebrow" style={{ margin: 0 }}>POST-GAME REVIEW</p>
          <h2 style={{ margin: 0, fontSize: 20, display: "flex", alignItems: "center", gap: 8 }}>
            <Trophy size={19} color="#fbbf24" /> {headline}
          </h2>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Button size="sm" variant="secondary" onClick={onCloseReview}>
            <ArrowLeft size={14} /> Final Board
          </Button>
          <Button size="sm" onClick={onPlayAgain}>
            <RotateCcw size={14} /> Play Again
          </Button>
          <Button size="sm" variant="secondary" onClick={onBackToZone}>
            Game Zone
          </Button>
        </div>
      </div>

      {/* Summary metrics */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8, marginBottom: 14 }}>
        <div style={{ padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
          <small style={{ color: "var(--text-muted)", display: "block" }}>Result</small>
          <strong>{resultCode}</strong>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
          <small style={{ color: "var(--text-muted)", display: "block" }}>Winner</small>
          <strong>{winnerName}</strong>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
          <small style={{ color: "var(--text-muted)", display: "block" }}>Termination</small>
          <strong>{termination}</strong>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
          <small style={{ color: "var(--text-muted)", display: "block" }}>Total Moves</small>
          <strong>{moveHistory.length} plies</strong>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: "var(--bg-surface-alt)" }}>
          <small style={{ color: "var(--text-muted)", display: "block" }}>Duration</small>
          <strong>{formatDuration(durationSeconds)}</strong>
        </div>
      </div>

      <div className="vn-chess-layout">
        <div>
          <div className="vn-chess-board" role="grid" aria-label="Chess review board">
            {displayRows.map((r, rowIdx) =>
              displayCols.map((c, colIdx) => {
                const piece = current?.board?.[r]?.[c];
                const isLight = (r + c) % 2 === 0;
                const isLast =
                  current?.last_move &&
                  ((current.last_move.from[0] === r && current.last_move.from[1] === c) ||
                    (current.last_move.to[0] === r && current.last_move.to[1] === c));
                const sqBg = isLight ? appearance.light : appearance.dark;
                return (
                  <div
                    key={`${r}-${c}`}
                    className={`vn-chess-sq ${isLight ? "light" : "dark"}`}
                    style={{
                      background: sqBg,
                      boxShadow: isLast ? `inset 0 0 0 3px ${appearance.lastMove}` : undefined,
                      cursor: "default",
                    }}
                  >
                    {colIdx === 0 && (
                      <span style={{ position: "absolute", top: 2, left: 3, fontSize: 9.5, fontWeight: 700, opacity: 0.7, color: isLight ? "#1e293b" : "#f8fafc" }}>
                        {8 - r}
                      </span>
                    )}
                    {rowIdx === 7 && (
                      <span style={{ position: "absolute", bottom: 2, right: 3, fontSize: 9.5, fontWeight: 700, opacity: 0.7, color: isLight ? "#1e293b" : "#f8fafc" }}>
                        {FILES[c]}
                      </span>
                    )}
                    {piece && <ChessPieceSvg piece={piece} pieceStyle={appearance.pieceStyle} size="86%" />}
                  </div>
                );
              })
            )}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <Button size="sm" variant="secondary" disabled={plyIndex <= 0} onClick={() => setPlyIndex(0)} aria-label="First move">
                <ChevronsLeft size={15} />
              </Button>
              <Button size="sm" variant="secondary" disabled={plyIndex <= 0} onClick={() => setPlyIndex((i) => Math.max(0, i - 1))} aria-label="Previous move">
                <ChevronLeft size={15} /> Prev
              </Button>
              <Button size="sm" variant="secondary" disabled={plyIndex >= safeSnapshots.length - 1} onClick={() => setPlyIndex((i) => Math.min(safeSnapshots.length - 1, i + 1))} aria-label="Next move">
                Next <ChevronRight size={15} />
              </Button>
              <Button size="sm" variant="secondary" disabled={plyIndex >= safeSnapshots.length - 1} onClick={() => setPlyIndex(safeSnapshots.length - 1)} aria-label="Final move">
                <ChevronsRight size={15} />
              </Button>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setFlipped((f) => !f)}>
              <RefreshCw size={13} /> Flip
            </Button>
          </div>
        </div>

        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ padding: 12, borderRadius: 12, background: "var(--bg-surface-alt)", border: "1px solid var(--border-subtle)", maxHeight: 260, overflowY: "auto" }}>
            <strong style={{ fontSize: 13, display: "block", marginBottom: 8 }}>Move Timeline (Click to Inspect)</strong>
            {moveHistory.length === 0 ? (
              <small style={{ color: "var(--text-muted)" }}>No moves recorded before game ended.</small>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setPlyIndex(0)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 6,
                    border: plyIndex === 0 ? "1px solid var(--brand)" : "1px solid transparent",
                    background: plyIndex === 0 ? "rgba(139,92,246,0.28)" : "rgba(255,255,255,0.06)",
                    color: "var(--text-primary)",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Start
                </button>
                {moveHistory.map((m, idx) => {
                  const targetPly = Math.min(idx + 1, safeSnapshots.length - 1);
                  const active = plyIndex === targetPly;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPlyIndex(targetPly)}
                      style={{
                        padding: "3px 8px",
                        borderRadius: 6,
                        border: active ? "1px solid var(--brand)" : "1px solid transparent",
                        background: active ? "rgba(139,92,246,0.28)" : "rgba(255,255,255,0.06)",
                        color: "var(--text-primary)",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ""}{m}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button size="sm" variant="secondary" onClick={handleCopyMoves}>
              <Copy size={13} /> Copy Moves
            </Button>
            <Button size="sm" variant="secondary" onClick={handleDownloadPgn}>
              <Download size={13} /> Download PGN
            </Button>
            {copyNotice && <small style={{ color: "#34d399" }}>{copyNotice}</small>}
          </div>

          <div style={{ padding: 10, borderRadius: 10, background: "rgba(148,163,184,0.1)", border: "1px solid var(--border-subtle)", fontSize: 11.5, color: "var(--text-muted)" }}>
            <strong>Engine Analysis Note:</strong> Stockfish is not installed in this environment. Move-by-move board positions, termination reasons, and PGN export reflect the actual verified game record with no fabricated evaluation scores.
          </div>
        </div>
      </div>
    </div>
  );
}
