"""Complete Connect Four (7x6) rules engine."""
ROWS = 6
COLS = 7


def initial_connect_four_state():
    return {
        "board": [[None for _ in range(COLS)] for _ in range(ROWS)],
        "turn_symbol": "R",  # "R" | "Y"
        "winner": None,
        "winner_symbol": None,
        "winning_cells": None,
        "draw": False,
        "move_history": [],
        "last_move": None,
    }


def _check_winner(board, row, col, symbol):
    directions = ((0, 1), (1, 0), (1, 1), (1, -1))
    for dr, dc in directions:
        cells = [[row, col]]
        for step in (1, -1):
            r, c = row + dr * step, col + dc * step
            while 0 <= r < ROWS and 0 <= c < COLS and board[r][c] == symbol:
                cells.append([r, c])
                r += dr * step
                c += dc * step
        if len(cells) >= 4:
            return cells[:4]
    return None


def apply_connect_four_move(state, col, symbol):
    if state.get("winner_symbol") or state.get("draw"):
        return None, "Game is already over."
    if isinstance(col, bool) or not isinstance(col, int) or not (0 <= col < COLS):
        return None, "Column must be between 0 and 6."

    board = [row[:] for row in state["board"]]
    drop_row = None
    for r in range(ROWS - 1, -1, -1):
        if board[r][col] is None:
            drop_row = r
            break
    if drop_row is None:
        return None, "That column is already full."

    board[drop_row][col] = symbol
    win_cells = _check_winner(board, drop_row, col, symbol)
    history = list(state.get("move_history") or [])
    history.append({"row": drop_row, "col": col, "symbol": symbol})

    is_draw = win_cells is None and all(board[0][c] is not None for c in range(COLS))
    next_symbol = "Y" if symbol == "R" else "R"

    return {
        "board": board,
        "turn_symbol": next_symbol,
        "winner": None,
        "winner_symbol": symbol if win_cells else None,
        "winning_cells": win_cells,
        "draw": is_draw,
        "move_history": history,
        "last_move": {"row": drop_row, "col": col, "symbol": symbol},
    }, None
