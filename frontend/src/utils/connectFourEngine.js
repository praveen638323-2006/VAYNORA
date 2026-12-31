export const C4_ROWS = 6;
export const C4_COLS = 7;

export function createConnectFourState() {
  return {
    board: Array.from({ length: C4_ROWS }, () => Array(C4_COLS).fill(null)),
    turn_symbol: "R",
    winner_symbol: null,
    winning_cells: null,
    draw: false,
    move_history: [],
    last_move: null,
  };
}

export function checkConnectFourWinner(board, row, col, symbol) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    const cells = [[row, col]];
    for (const step of [1, -1]) {
      let r = row + dr * step;
      let c = col + dc * step;
      while (r >= 0 && r < C4_ROWS && c >= 0 && c < C4_COLS && board[r][c] === symbol) {
        cells.push([r, c]);
        r += dr * step;
        c += dc * step;
      }
    }
    if (cells.length >= 4) return cells.slice(0, 4);
  }
  return null;
}

export function applyConnectFourMove(state, col, symbol = state.turn_symbol) {
  if (state.winner_symbol || state.draw) return { state: null, error: "Game is over." };
  if (col < 0 || col >= C4_COLS) return { state: null, error: "Invalid column." };
  const board = state.board.map((r) => [...r]);
  let dropRow = -1;
  for (let r = C4_ROWS - 1; r >= 0; r -= 1) {
    if (!board[r][col]) {
      dropRow = r;
      break;
    }
  }
  if (dropRow === -1) return { state: null, error: "Column is full." };

  board[dropRow][col] = symbol;
  const winCells = checkConnectFourWinner(board, dropRow, col, symbol);
  const draw = !winCells && board[0].every(Boolean);
  return {
    state: {
      board,
      turn_symbol: symbol === "R" ? "Y" : "R",
      winner_symbol: winCells ? symbol : null,
      winning_cells: winCells,
      draw,
      move_history: [...(state.move_history || []), { row: dropRow, col, symbol }],
      last_move: { row: dropRow, col, symbol },
    },
    error: null,
  };
}

export function pickConnectFourAiColumn(state, difficulty = "medium", aiSymbol = "Y") {
  const validCols = [];
  for (let c = 0; c < C4_COLS; c += 1) {
    if (!state.board[0][c]) validCols.push(c);
  }
  if (!validCols.length) return -1;
  if (difficulty === "easy") {
    return validCols[Math.floor(Math.random() * validCols.length)];
  }
  const oppSymbol = aiSymbol === "Y" ? "R" : "Y";
  // Win immediately
  for (const c of validCols) {
    const { state: test } = applyConnectFourMove(state, c, aiSymbol);
    if (test?.winner_symbol === aiSymbol) return c;
  }
  // Block opponent immediate win
  for (const c of validCols) {
    const { state: test } = applyConnectFourMove(state, c, oppSymbol);
    if (test?.winner_symbol === oppSymbol) return c;
  }
  if (difficulty === "hard") {
    // Prefer center and avoid gifting opponent a win on next move
    const safeCols = validCols.filter((c) => {
      const { state: after } = applyConnectFourMove(state, c, aiSymbol);
      if (!after || after.draw) return true;
      return !validCols.some((oc) => {
        const { state: opp } = applyConnectFourMove(after, oc, oppSymbol);
        return opp?.winner_symbol === oppSymbol;
      });
    });
    const pool = safeCols.length ? safeCols : validCols;
    return pool.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3))[0];
  }
  return validCols.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3))[0];
}
