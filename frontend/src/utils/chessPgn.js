/**
 * Pure PGN & move formatting helpers for Chess Game Review.
 */

export function formatChessResultCode(state) {
  if (!state) return "*";
  if (state.draw || state.stalemate) return "1/2-1/2";
  if (state.winner_color === "w") return "1-0";
  if (state.winner_color === "b") return "0-1";
  return "*";
}

export function formatMoveText(moveHistory = []) {
  const parts = [];
  for (let i = 0; i < moveHistory.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const white = moveHistory[i] || "";
    const black = moveHistory[i + 1];
    parts.push(black ? `${moveNum}. ${white} ${black}` : `${moveNum}. ${white}`);
  }
  return parts.join(" ");
}

export function getTerminationLabel(state) {
  if (!state) return "Completed";
  if (state.resigned || state.termination_reason === "resignation") return "Resignation";
  if (state.checkmate) return "Checkmate";
  if (state.stalemate) return "Stalemate";
  if (state.draw) {
    return state.draw_reason ? `Draw (${state.draw_reason})` : "Draw";
  }
  return "Completed";
}

export function getResultHeadline(state) {
  if (!state) return "Game Over";
  if (state.resigned || state.termination_reason === "resignation") {
    const loser = state.resigned_color === "b" ? "Black" : "White";
    const winner = loser === "White" ? "Black" : "White";
    return `${loser} resigned. ${winner} wins!`;
  }
  if (state.checkmate) {
    const winner = state.winner_color === "w" ? "White" : "Black";
    return `${winner} wins by Checkmate!`;
  }
  if (state.stalemate) return "Stalemate — Draw!";
  if (state.draw) {
    return `Draw (${state.draw_reason || "agreement"})`;
  }
  return "Game Over";
}

export function buildChessPgn({
  whiteName = "White",
  blackName = "Black",
  moveHistory = [],
  state = {},
  dateIso = new Date().toISOString(),
}) {
  const dateStr = dateIso.slice(0, 10).replace(/-/g, ".");
  const result = formatChessResultCode(state);
  const termination = getTerminationLabel(state);
  const movesStr = formatMoveText(moveHistory);
  const headers = [
    `[Event "VAYNORA Chess Match"]`,
    `[Site "VAYNORA Game Zone"]`,
    `[Date "${dateStr}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${result}"]`,
    `[Termination "${termination}"]`,
  ];
  return `${headers.join("\n")}\n\n${movesStr ? `${movesStr} ` : ""}${result}\n`;
}
