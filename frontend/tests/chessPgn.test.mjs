import test from "node:test";
import assert from "node:assert/strict";
import {
  buildChessPgn,
  formatChessResultCode,
  formatMoveText,
  getResultHeadline,
  getTerminationLabel,
} from "../src/utils/chessPgn.js";

test("Chess resignation reports correct winner and never pretends checkmate", () => {
  const whiteResigned = {
    resigned: true,
    resigned_color: "w",
    winner_color: "b",
    termination_reason: "resignation",
    checkmate: false,
  };
  assert.equal(getResultHeadline(whiteResigned), "White resigned. Black wins!");
  assert.equal(getTerminationLabel(whiteResigned), "Resignation");
  assert.equal(formatChessResultCode(whiteResigned), "0-1");

  const blackResigned = {
    resigned: true,
    resigned_color: "b",
    winner_color: "w",
    termination_reason: "resignation",
    checkmate: false,
  };
  assert.equal(getResultHeadline(blackResigned), "Black resigned. White wins!");
  assert.equal(formatChessResultCode(blackResigned), "1-0");
});

test("Chess PGN export formats headers, moves, and draw/checkmate results", () => {
  assert.equal(formatMoveText(["e4", "e5", "Nf3"]), "1. e4 e5 2. Nf3");
  const pgn = buildChessPgn({
    whiteName: "Alice",
    blackName: "Bob",
    moveHistory: ["f3", "e5", "g4", "Qh4#"],
    state: { checkmate: true, winner_color: "b" },
    dateIso: "2026-12-30T00:00:00Z",
  });
  assert.match(pgn, /\[White "Alice"\]/);
  assert.match(pgn, /\[Black "Bob"\]/);
  assert.match(pgn, /\[Result "0-1"\]/);
  assert.match(pgn, /\[Termination "Checkmate"\]/);
  assert.match(pgn, /1\. f3 e5 2\. g4 Qh4# 0-1/);

  assert.equal(formatChessResultCode({ stalemate: true, draw: true }), "1/2-1/2");
});
