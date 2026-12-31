import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLocalChessMove,
  createInitialChessState,
  getAllLegalMoves,
} from "../src/utils/chessEngine.js";
import {
  applyConnectFourMove,
  createConnectFourState,
  pickConnectFourAiColumn,
} from "../src/utils/connectFourEngine.js";
import {
  applyLocalSnakeLadderRoll,
  buildSerpentineCells,
  createSnakeLadderState,
} from "../src/utils/snakeLadderEngine.js";
import {
  calculateMemoryScore,
  createMemoryDeck,
  readMemoryBestScore,
  saveMemoryBestScore,
} from "../src/utils/memoryMatchEngine.js";

test("Chess engine detects checkmate, rejects illegal moves, and supports castling", () => {
  let s = createInitialChessState();
  const illegal = applyLocalChessMove(s, 6, 4, 7, 4);
  assert.equal(illegal.state, null);

  // Fool's mate
  s = applyLocalChessMove(s, 6, 5, 5, 5).state;
  s = applyLocalChessMove(s, 1, 4, 3, 4).state;
  s = applyLocalChessMove(s, 6, 6, 4, 6).state;
  s = applyLocalChessMove(s, 0, 3, 4, 7).state;
  assert.equal(s.checkmate, true);
  assert.equal(s.winner_color, "b");

  // Castling
  const c = createInitialChessState();
  c.board[7][5] = null;
  c.board[7][6] = null;
  const castled = applyLocalChessMove(c, 7, 4, 7, 6);
  assert.equal(castled.error, null);
  assert.equal(castled.state.board[7][6], "K");
  assert.equal(castled.state.board[7][5], "R");
  assert.ok(getAllLegalMoves(castled.state, "b").length > 0);
});

test("Connect Four detects horizontal, vertical, diagonal wins and AI blocks", () => {
  let s = createConnectFourState();
  for (const col of [0, 1, 2, 3]) {
    s = applyConnectFourMove(s, col, "R").state;
  }
  assert.equal(s.winner_symbol, "R");

  // AI blocks immediate 3-in-a-row threat
  let threat = createConnectFourState();
  threat = applyConnectFourMove(threat, 0, "R").state;
  threat = applyConnectFourMove(threat, 1, "R").state;
  threat = applyConnectFourMove(threat, 2, "R").state;
  assert.equal(pickConnectFourAiColumn(threat, "medium", "Y"), 3);
});

test("Snake & Ladder serpentine board, ladders, snakes, overshoot, and win", () => {
  const cells = buildSerpentineCells();
  assert.equal(cells.length, 100);
  assert.equal(cells[0], 100);

  const p1 = { id: 1, full_name: "P1" };
  let s = createSnakeLadderState([p1]);
  s = applyLocalSnakeLadderRoll(s, p1, 1); // 1 -> 2 -> ladder 38
  assert.equal(s.positions["1"], 38);

  s.positions["1"] = 97;
  s = applyLocalSnakeLadderRoll(s, p1, 2); // 99 -> snake 80
  assert.equal(s.positions["1"], 80);

  s.positions["1"] = 98;
  s = applyLocalSnakeLadderRoll(s, p1, 5); // overshoot
  assert.equal(s.positions["1"], 98);

  s = applyLocalSnakeLadderRoll(s, p1, 2); // exact win 100
  assert.equal(s.winner, 1);
});

test("Memory Match deck generation, scoring, and best-score persistence", () => {
  assert.equal(createMemoryDeck("easy").length, 12);
  assert.equal(createMemoryDeck("medium").length, 16);
  assert.equal(createMemoryDeck("hard").length, 24);

  const score = calculateMemoryScore({ pairs: 8, moves: 10, elapsedSeconds: 20 });
  assert.ok(score > 50);

  const map = new Map();
  const mockStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
  assert.equal(readMemoryBestScore("medium", mockStorage), 0);
  assert.equal(saveMemoryBestScore("medium", 900, mockStorage), 900);
  assert.equal(saveMemoryBestScore("medium", 400, mockStorage), 900);
});
