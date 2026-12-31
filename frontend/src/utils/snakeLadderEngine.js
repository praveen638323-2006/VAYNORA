export const SL_LADDERS = {
  2: 38, 7: 14, 8: 31, 15: 26, 21: 42, 28: 84,
  36: 44, 51: 67, 71: 91, 78: 98, 87: 94,
};

export const SL_SNAKES = {
  16: 6, 46: 25, 49: 11, 62: 19, 64: 60,
  74: 53, 89: 68, 92: 88, 95: 75, 99: 80,
};

export const SL_COLORS = ["#8B5CF6", "#22D3EE", "#10B981", "#F59E0B"];

export function buildSerpentineCells() {
  const rows = [];
  for (let r = 9; r >= 0; r -= 1) {
    const start = r * 10 + 1;
    const row = Array.from({ length: 10 }, (_, i) => start + i);
    if (r % 2 === 1) row.reverse();
    rows.push(...row);
  }
  return rows;
}

export function cellToPercentCenter(cell) {
  const idx = Math.max(1, Math.min(100, cell)) - 1;
  const rowFromBottom = Math.floor(idx / 10);
  const colRaw = idx % 10;
  const col = rowFromBottom % 2 === 1 ? 9 - colRaw : colRaw;
  const rowFromTop = 9 - rowFromBottom;
  return { x: col * 10 + 5, y: rowFromTop * 10 + 5 };
}

export function createSnakeLadderState(players) {
  const positions = {};
  for (const p of players) positions[String(p.id)] = 1;
  return {
    positions,
    last_roll: null,
    last_event: null,
    winner: null,
    move_history: [],
    snakes: { ...SL_SNAKES },
    ladders: { ...SL_LADDERS },
  };
}

export function applyLocalSnakeLadderRoll(state, player, forcedDice = null) {
  if (state.winner !== null) return state;
  const dice = forcedDice || Math.floor(Math.random() * 6) + 1;
  const pid = String(player.id);
  const start = Number(state.positions[pid] || 1);
  const tentative = start + dice;
  let end = tentative;
  let type = "move";

  if (tentative > 100) {
    end = start;
    type = "overshoot";
  } else if (SL_LADDERS[tentative]) {
    end = SL_LADDERS[tentative];
    type = "ladder";
  } else if (SL_SNAKES[tentative]) {
    end = SL_SNAKES[tentative];
    type = "snake";
  }

  return {
    ...state,
    positions: { ...state.positions, [pid]: end },
    last_roll: dice,
    last_event: { type, from: start, to: end, dice },
    winner: end === 100 ? player.id : null,
    move_history: [
      ...(state.move_history || []).slice(-49),
      { player_id: player.id, player_name: player.full_name, dice, from: start, to: end, event: type },
    ],
  };
}
