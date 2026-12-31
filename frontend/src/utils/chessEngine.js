export const FILES = "abcdefgh";
export const PIECE_UNICODE = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟",
};

export function createInitialChessBoard() {
  return [
    ["r", "n", "b", "q", "k", "b", "n", "r"],
    ["p", "p", "p", "p", "p", "p", "p", "p"],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ["P", "P", "P", "P", "P", "P", "P", "P"],
    ["R", "N", "B", "Q", "K", "B", "N", "R"],
  ];
}

export function createInitialChessState(clockMs = 10 * 60 * 1000) {
  return {
    board: createInitialChessBoard(),
    turn: "w",
    castling: { K: true, Q: true, k: true, q: true },
    en_passant: null,
    halfmove_clock: 0,
    fullmove_number: 1,
    move_history: [],
    captured: { w: [], b: [] },
    last_move: null,
    in_check: false,
    checkmate: false,
    stalemate: false,
    draw: false,
    draw_reason: null,
    winner_color: null,
    white_ms: clockMs,
    black_ms: clockMs,
  };
}

export function pieceColor(piece) {
  if (!piece) return null;
  return piece === piece.toUpperCase() ? "w" : "b";
}

function opposite(color) {
  return color === "w" ? "b" : "w";
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function sqName(r, c) {
  return `${FILES[c]}${8 - r}`;
}

function findKing(board, color) {
  const target = color === "w" ? "K" : "k";
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      if (board[r][c] === target) return [r, c];
    }
  }
  return null;
}

export function isSquareAttacked(board, row, col, byColor) {
  if (byColor === "w") {
    for (const dc of [-1, 1]) {
      const rr = row + 1;
      const cc = col + dc;
      if (inBounds(rr, cc) && board[rr][cc] === "P") return true;
    }
  } else {
    for (const dc of [-1, 1]) {
      const rr = row - 1;
      const cc = col + dc;
      if (inBounds(rr, cc) && board[rr][cc] === "p") return true;
    }
  }

  const knight = byColor === "w" ? "N" : "n";
  for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
    const rr = row + dr;
    const cc = col + dc;
    if (inBounds(rr, cc) && board[rr][cc] === knight) return true;
  }

  const king = byColor === "w" ? "K" : "k";
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (!dr && !dc) continue;
      const rr = row + dr;
      const cc = col + dc;
      if (inBounds(rr, cc) && board[rr][cc] === king) return true;
    }
  }

  const orth = byColor === "w" ? ["R", "Q"] : ["r", "q"];
  for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
    let rr = row + dr;
    let cc = col + dc;
    while (inBounds(rr, cc)) {
      const p = board[rr][cc];
      if (p) {
        if (orth.includes(p)) return true;
        break;
      }
      rr += dr;
      cc += dc;
    }
  }

  const diag = byColor === "w" ? ["B", "Q"] : ["b", "q"];
  for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
    let rr = row + dr;
    let cc = col + dc;
    while (inBounds(rr, cc)) {
      const p = board[rr][cc];
      if (p) {
        if (diag.includes(p)) return true;
        break;
      }
      rr += dr;
      cc += dc;
    }
  }
  return false;
}

export function isKingInCheck(board, color) {
  const pos = findKing(board, color);
  if (!pos) return false;
  return isSquareAttacked(board, pos[0], pos[1], opposite(color));
}

function pseudoMoves(state, r, c) {
  const board = state.board;
  const piece = board[r][c];
  if (!piece) return [];
  const color = pieceColor(piece);
  const kind = piece.toLowerCase();
  const moves = [];

  if (kind === "p") {
    const dir = color === "w" ? -1 : 1;
    const startRow = color === "w" ? 6 : 1;
    const promoRow = color === "w" ? 0 : 7;
    const nr = r + dir;
    if (inBounds(nr, c) && !board[nr][c]) {
      if (nr === promoRow) {
        for (const p of ["q", "r", "b", "n"]) moves.push({ row: nr, col: c, promotion: p });
      } else {
        moves.push({ row: nr, col: c, promotion: null });
        const nr2 = r + 2 * dir;
        if (r === startRow && !board[nr2][c]) moves.push({ row: nr2, col: c, promotion: null });
      }
    }
    const ep = state.en_passant;
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = board[nr][nc];
      if (target && pieceColor(target) !== color) {
        if (nr === promoRow) {
          for (const p of ["q", "r", "b", "n"]) moves.push({ row: nr, col: nc, promotion: p });
        } else {
          moves.push({ row: nr, col: nc, promotion: null });
        }
      } else if (ep && ep[0] === nr && ep[1] === nc) {
        moves.push({ row: nr, col: nc, promotion: null });
      }
    }
  } else if (kind === "n") {
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && pieceColor(board[nr][nc]) !== color) {
        moves.push({ row: nr, col: nc, promotion: null });
      }
    }
  } else if (kind === "b" || kind === "r" || kind === "q") {
    const dirs = [];
    if (kind === "b" || kind === "q") dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
    if (kind === "r" || kind === "q") dirs.push([-1,0],[1,0],[0,-1],[0,1]);
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        const target = board[nr][nc];
        if (!target) {
          moves.push({ row: nr, col: nc, promotion: null });
        } else {
          if (pieceColor(target) !== color) moves.push({ row: nr, col: nc, promotion: null });
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  } else if (kind === "k") {
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (!dr && !dc) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (inBounds(nr, nc) && pieceColor(board[nr][nc]) !== color) {
          moves.push({ row: nr, col: nc, promotion: null });
        }
      }
    }
    const castling = state.castling || {};
    const homeRow = color === "w" ? 7 : 0;
    const opp = opposite(color);
    const rook = color === "w" ? "R" : "r";
    if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, opp)) {
      if (
        castling[color === "w" ? "K" : "k"] &&
        !board[homeRow][5] &&
        !board[homeRow][6] &&
        board[homeRow][7] === rook &&
        !isSquareAttacked(board, homeRow, 5, opp) &&
        !isSquareAttacked(board, homeRow, 6, opp)
      ) {
        moves.push({ row: homeRow, col: 6, promotion: null });
      }
      if (
        castling[color === "w" ? "Q" : "q"] &&
        !board[homeRow][3] &&
        !board[homeRow][2] &&
        !board[homeRow][1] &&
        board[homeRow][0] === rook &&
        !isSquareAttacked(board, homeRow, 3, opp) &&
        !isSquareAttacked(board, homeRow, 2, opp)
      ) {
        moves.push({ row: homeRow, col: 2, promotion: null });
      }
    }
  }
  return moves;
}

function applyRawMove(state, fr, fc, tr, tc, promotion = null) {
  const board = state.board.map((row) => [...row]);
  const piece = board[fr][fc];
  const color = pieceColor(piece);
  const kind = piece.toLowerCase();
  let captured = board[tr][tc];
  let epCapture = false;

  if (kind === "p" && state.en_passant && tr === state.en_passant[0] && tc === state.en_passant[1] && !captured) {
    const capRow = tr + (color === "w" ? 1 : -1);
    captured = board[capRow][tc];
    board[capRow][tc] = null;
    epCapture = true;
  }

  board[tr][tc] = piece;
  board[fr][fc] = null;

  let castle = null;
  if (kind === "k" && Math.abs(tc - fc) === 2) {
    if (tc === 6) {
      board[tr][5] = board[tr][7];
      board[tr][7] = null;
      castle = "O-O";
    } else if (tc === 2) {
      board[tr][3] = board[tr][0];
      board[tr][0] = null;
      castle = "O-O-O";
    }
  }

  let promoApplied = null;
  if (kind === "p" && (tr === 0 || tr === 7)) {
    const p = ["q", "r", "b", "n"].includes(String(promotion || "q").toLowerCase())
      ? String(promotion || "q").toLowerCase()
      : "q";
    board[tr][tc] = color === "w" ? p.toUpperCase() : p;
    promoApplied = p;
  }
  return { board, captured, epCapture, castle, promoApplied };
}

export function getLegalMovesForSquare(state, fr, fc) {
  const piece = state.board[fr]?.[fc];
  if (!piece || pieceColor(piece) !== state.turn) return [];
  return pseudoMoves(state, fr, fc).filter((m) => {
    const { board } = applyRawMove(state, fr, fc, m.row, m.col, m.promotion);
    return !isKingInCheck(board, state.turn);
  });
}

export function getAllLegalMoves(state, color = state.turn) {
  const out = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = state.board[r][c];
      if (!p || pieceColor(p) !== color) continue;
      for (const m of pseudoMoves(state, r, c)) {
        const { board } = applyRawMove(state, r, c, m.row, m.col, m.promotion);
        if (!isKingInCheck(board, color)) out.push({ from: [r, c], to: [m.row, m.col], promotion: m.promotion });
      }
    }
  }
  return out;
}

export function applyLocalChessMove(state, fr, fc, tr, tc, promotion = null) {
  if (state.checkmate || state.stalemate || state.draw) return { state: null, error: "Game is over." };
  const piece = state.board[fr]?.[fc];
  const color = state.turn;
  if (!piece || pieceColor(piece) !== color) return { state: null, error: "Select one of your pieces." };

  const legal = getLegalMovesForSquare(state, fr, fc);
  const match = legal.find((m) => m.row === tr && m.col === tc && (!m.promotion || !promotion || m.promotion === promotion));
  if (!match) return { state: null, error: "Illegal chess move." };

  const next = {
    ...state,
    castling: { ...state.castling },
    captured: { w: [...(state.captured?.w || [])], b: [...(state.captured?.b || [])] },
    move_history: [...(state.move_history || [])],
  };

  const { board, captured, epCapture, castle, promoApplied } = applyRawMove(
    next,
    fr,
    fc,
    tr,
    tc,
    match.promotion ? promotion || "q" : null
  );
  next.board = board;

  if (piece === "K") next.castling.K = next.castling.Q = false;
  else if (piece === "k") next.castling.k = next.castling.q = false;
  else if (piece === "R") {
    if (fr === 7 && fc === 0) next.castling.Q = false;
    if (fr === 7 && fc === 7) next.castling.K = false;
  } else if (piece === "r") {
    if (fr === 0 && fc === 0) next.castling.q = false;
    if (fr === 0 && fc === 7) next.castling.k = false;
  }
  if (tr === 7 && tc === 0) next.castling.Q = false;
  if (tr === 7 && tc === 7) next.castling.K = false;
  if (tr === 0 && tc === 0) next.castling.q = false;
  if (tr === 0 && tc === 7) next.castling.k = false;

  next.en_passant = piece.toLowerCase() === "p" && Math.abs(tr - fr) === 2 ? [(fr + tr) / 2, fc] : null;
  if (captured) next.captured[color].push(captured);
  next.halfmove_clock = piece.toLowerCase() === "p" || captured ? 0 : next.halfmove_clock + 1;

  const opp = opposite(color);
  next.turn = opp;
  if (color === "b") next.fullmove_number += 1;

  const oppCheck = isKingInCheck(next.board, opp);
  const oppMoves = getAllLegalMoves(next, opp);
  next.in_check = oppCheck;

  let notation = castle || "";
  if (!notation) {
    let prefix = piece.toLowerCase() === "p" ? "" : piece.toUpperCase();
    if (piece.toLowerCase() === "p" && captured) prefix = FILES[fc];
    notation = `${prefix}${captured ? "x" : ""}${sqName(tr, tc)}${promoApplied ? `=${promoApplied.toUpperCase()}` : ""}${epCapture ? " e.p." : ""}`;
  }
  if (oppMoves.length === 0) {
    if (oppCheck) {
      next.checkmate = true;
      next.winner_color = color;
      notation += "#";
    } else {
      next.stalemate = true;
      next.draw = true;
      next.draw_reason = "stalemate";
    }
  } else if (oppCheck) {
    notation += "+";
  }

  next.last_move = { from: [fr, fc], to: [tr, tc], notation, piece, color };
  next.move_history.push(notation);
  if (!next.checkmate && !next.stalemate && next.halfmove_clock >= 100) {
    next.draw = true;
    next.draw_reason = "50-move rule";
  }
  return { state: next, error: null, captured: Boolean(captured) };
}
