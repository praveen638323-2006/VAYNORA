"""Complete pure-Python Chess rules engine for server-authoritative gameplay."""
import copy

DEFAULT_CLOCK_MS = 10 * 60 * 1000
FILES = "abcdefgh"


def initial_board():
    return [
        ["r", "n", "b", "q", "k", "b", "n", "r"],
        ["p", "p", "p", "p", "p", "p", "p", "p"],
        [None] * 8,
        [None] * 8,
        [None] * 8,
        [None] * 8,
        ["P", "P", "P", "P", "P", "P", "P", "P"],
        ["R", "N", "B", "Q", "K", "B", "N", "R"],
    ]


def initial_chess_state(clock_ms=DEFAULT_CLOCK_MS):
    return {
        "board": initial_board(),
        "turn": "w",  # "w" | "b"
        "castling": {"K": True, "Q": True, "k": True, "q": True},
        "en_passant": None,  # [row, col] target square or None
        "halfmove_clock": 0,
        "fullmove_number": 1,
        "move_history": [],
        "captured": {"w": [], "b": []},
        "last_move": None,
        "in_check": False,
        "checkmate": False,
        "stalemate": False,
        "draw": False,
        "draw_reason": None,
        "draw_offer_by": None,
        "winner_color": None,
        "winner": None,
        "white_ms": int(clock_ms),
        "black_ms": int(clock_ms),
    }


def _color(piece):
    if not piece:
        return None
    return "w" if piece.isupper() else "b"


def _opposite(color):
    return "b" if color == "w" else "w"


def _in_bounds(r, c):
    return 0 <= r < 8 and 0 <= c < 8


def _sq_name(r, c):
    return f"{FILES[c]}{8 - r}"


def _find_king(board, color):
    target = "K" if color == "w" else "k"
    for r in range(8):
        for c in range(8):
            if board[r][c] == target:
                return (r, c)
    return None


def is_square_attacked(board, row, col, by_color):
    # Pawn attacks
    if by_color == "w":
        for dc in (-1, 1):
            rr, cc = row + 1, col + dc
            if _in_bounds(rr, cc) and board[rr][cc] == "P":
                return True
    else:
        for dc in (-1, 1):
            rr, cc = row - 1, col + dc
            if _in_bounds(rr, cc) and board[rr][cc] == "p":
                return True

    # Knight attacks
    knight = "N" if by_color == "w" else "n"
    for dr, dc in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
        rr, cc = row + dr, col + dc
        if _in_bounds(rr, cc) and board[rr][cc] == knight:
            return True

    # King attacks
    king = "K" if by_color == "w" else "k"
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            rr, cc = row + dr, col + dc
            if _in_bounds(rr, cc) and board[rr][cc] == king:
                return True

    # Orthogonal (rook / queen)
    orth = ("R", "Q") if by_color == "w" else ("r", "q")
    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        rr, cc = row + dr, col + dc
        while _in_bounds(rr, cc):
            p = board[rr][cc]
            if p:
                if p in orth:
                    return True
                break
            rr += dr
            cc += dc

    # Diagonal (bishop / queen)
    diag = ("B", "Q") if by_color == "w" else ("b", "q")
    for dr, dc in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
        rr, cc = row + dr, col + dc
        while _in_bounds(rr, cc):
            p = board[rr][cc]
            if p:
                if p in diag:
                    return True
                break
            rr += dr
            cc += dc

    return False


def is_in_check(board, color):
    kpos = _find_king(board, color)
    if not kpos:
        return False
    return is_square_attacked(board, kpos[0], kpos[1], _opposite(color))


def _pseudo_moves(state, r, c):
    board = state["board"]
    piece = board[r][c]
    if not piece:
        return []
    color = _color(piece)
    kind = piece.lower()
    moves = []

    if kind == "p":
        direction = -1 if color == "w" else 1
        start_row = 6 if color == "w" else 1
        promo_row = 0 if color == "w" else 7

        # Single forward
        nr = r + direction
        if _in_bounds(nr, c) and board[nr][c] is None:
            if nr == promo_row:
                for p in ("q", "r", "b", "n"):
                    moves.append((nr, c, p))
            else:
                moves.append((nr, c, None))
                # Double forward
                nr2 = r + 2 * direction
                if r == start_row and board[nr2][c] is None:
                    moves.append((nr2, c, None))

        # Captures & en passant
        ep = state.get("en_passant")
        for dc in (-1, 1):
            nc = c + dc
            if not _in_bounds(nr, nc):
                continue
            target = board[nr][nc]
            if target and _color(target) != color:
                if nr == promo_row:
                    for p in ("q", "r", "b", "n"):
                        moves.append((nr, nc, p))
                else:
                    moves.append((nr, nc, None))
            elif ep and ep[0] == nr and ep[1] == nc:
                moves.append((nr, nc, None))

    elif kind == "n":
        for dr, dc in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
            nr, nc = r + dr, c + dc
            if _in_bounds(nr, nc) and _color(board[nr][nc]) != color:
                moves.append((nr, nc, None))

    elif kind in ("b", "r", "q"):
        dirs = []
        if kind in ("b", "q"):
            dirs.extend(((-1, -1), (-1, 1), (1, -1), (1, 1)))
        if kind in ("r", "q"):
            dirs.extend(((-1, 0), (1, 0), (0, -1), (0, 1)))
        for dr, dc in dirs:
            nr, nc = r + dr, c + dc
            while _in_bounds(nr, nc):
                target = board[nr][nc]
                if not target:
                    moves.append((nr, nc, None))
                else:
                    if _color(target) != color:
                        moves.append((nr, nc, None))
                    break
                nr += dr
                nc += dc

    elif kind == "k":
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if dr == 0 and dc == 0:
                    continue
                nr, nc = r + dr, c + dc
                if _in_bounds(nr, nc) and _color(board[nr][nc]) != color:
                    moves.append((nr, nc, None))

        # Castling
        castling = state.get("castling") or {}
        home_row = 7 if color == "w" else 0
        opp = _opposite(color)
        if r == home_row and c == 4 and not is_square_attacked(board, home_row, 4, opp):
            k_key = "K" if color == "w" else "k"
            q_key = "Q" if color == "w" else "q"
            rook_char = "R" if color == "w" else "r"
            if (
                castling.get(k_key)
                and board[home_row][5] is None
                and board[home_row][6] is None
                and board[home_row][7] == rook_char
                and not is_square_attacked(board, home_row, 5, opp)
                and not is_square_attacked(board, home_row, 6, opp)
            ):
                moves.append((home_row, 6, None))
            if (
                castling.get(q_key)
                and board[home_row][3] is None
                and board[home_row][2] is None
                and board[home_row][1] is None
                and board[home_row][0] == rook_char
                and not is_square_attacked(board, home_row, 3, opp)
                and not is_square_attacked(board, home_row, 2, opp)
            ):
                moves.append((home_row, 2, None))

    return moves


def _apply_raw_move(state, fr, fc, tr, tc, promotion=None):
    board = [row[:] for row in state["board"]]
    piece = board[fr][fc]
    color = _color(piece)
    kind = piece.lower()
    captured = board[tr][tc]
    en_passant_capture = False

    # En passant capture
    ep = state.get("en_passant")
    if kind == "p" and ep and tr == ep[0] and tc == ep[1] and captured is None:
        cap_row = tr + (1 if color == "w" else -1)
        captured = board[cap_row][tc]
        board[cap_row][tc] = None
        en_passant_capture = True

    board[tr][tc] = piece
    board[fr][fc] = None

    # Castling rook movement
    is_castle = None
    if kind == "k" and abs(tc - fc) == 2:
        if tc == 6:
            board[tr][5] = board[tr][7]
            board[tr][7] = None
            is_castle = "O-O"
        elif tc == 2:
            board[tr][3] = board[tr][0]
            board[tr][0] = None
            is_castle = "O-O-O"

    # Promotion
    promo_applied = None
    if kind == "p" and tr in (0, 7):
        p_choice = (promotion or "q").lower()
        if p_choice not in ("q", "r", "b", "n"):
            p_choice = "q"
        board[tr][tc] = p_choice.upper() if color == "w" else p_choice
        promo_applied = p_choice

    return board, captured, en_passant_capture, is_castle, promo_applied


def get_legal_moves(state, color=None):
    turn = color or state["turn"]
    board = state["board"]
    legal = []
    for r in range(8):
        for c in range(8):
            p = board[r][c]
            if not p or _color(p) != turn:
                continue
            for tr, tc, promo in _pseudo_moves(state, r, c):
                next_board, _cap, _ep, _castle, _promo = _apply_raw_move(state, r, c, tr, tc, promo)
                if not is_in_check(next_board, turn):
                    legal.append({"from": [r, c], "to": [tr, tc], "promotion": promo})
    return legal


def apply_chess_move(state, fr, fc, tr, tc, promotion=None):
    if state.get("checkmate") or state.get("stalemate") or state.get("draw"):
        return None, "Game is already over."
    if not (_in_bounds(fr, fc) and _in_bounds(tr, tc)):
        return None, "Move coordinates are out of bounds."

    piece = state["board"][fr][fc]
    color = state["turn"]
    if not piece or _color(piece) != color:
        return None, "No piece of yours on the source square."

    pseudo = _pseudo_moves(state, fr, fc)
    matched = None
    for pr, pc, pp in pseudo:
        if pr == tr and pc == tc:
            if pp is None or promotion is None or pp == str(promotion).lower():
                matched = (pr, pc, pp)
                break
    if not matched:
        return None, "Illegal chess move."

    next_state = copy.deepcopy(state)
    promo_use = promotion if matched[2] is not None else None
    if matched[2] is not None and not promo_use:
        promo_use = "q"

    next_board, captured, ep_cap, is_castle, promo_applied = _apply_raw_move(
        next_state, fr, fc, tr, tc, promo_use
    )
    if is_in_check(next_board, color):
        return None, "Move leaves your king in check."

    next_state["board"] = next_board

    # Update castling rights
    castling = next_state["castling"]
    if piece == "K":
        castling["K"] = castling["Q"] = False
    elif piece == "k":
        castling["k"] = castling["q"] = False
    elif piece == "R":
        if (fr, fc) == (7, 0):
            castling["Q"] = False
        elif (fr, fc) == (7, 7):
            castling["K"] = False
    elif piece == "r":
        if (fr, fc) == (0, 0):
            castling["q"] = False
        elif (fr, fc) == (0, 7):
            castling["k"] = False

    if (tr, tc) == (7, 0):
        castling["Q"] = False
    elif (tr, tc) == (7, 7):
        castling["K"] = False
    elif (tr, tc) == (0, 0):
        castling["q"] = False
    elif (tr, tc) == (0, 7):
        castling["k"] = False

    # Update en passant target
    if piece.lower() == "p" and abs(tr - fr) == 2:
        next_state["en_passant"] = [(fr + tr) // 2, fc]
    else:
        next_state["en_passant"] = None

    # Update captured list
    if captured:
        next_state["captured"][color].append(captured)

    # Clocks & move counters
    if piece.lower() == "p" or captured:
        next_state["halfmove_clock"] = 0
    else:
        next_state["halfmove_clock"] += 1

    opp = _opposite(color)
    next_state["turn"] = opp
    if color == "b":
        next_state["fullmove_number"] += 1

    # Clear pending draw offer on move
    next_state["draw_offer_by"] = None

    # Check status for opponent
    opp_in_check = is_in_check(next_board, opp)
    opp_legal = get_legal_moves(next_state, opp)
    next_state["in_check"] = opp_in_check

    # Notation
    if is_castle:
        notation = is_castle
    else:
        prefix = "" if piece.lower() == "p" else piece.upper()
        cap_sym = "x" if captured else ""
        if piece.lower() == "p" and captured:
            prefix = FILES[fc]
        promo_sym = f"={promo_applied.upper()}" if promo_applied else ""
        notation = f"{prefix}{cap_sym}{_sq_name(tr, tc)}{promo_sym}"
        if ep_cap:
            notation += " e.p."

    if len(opp_legal) == 0:
        if opp_in_check:
            next_state["checkmate"] = True
            next_state["winner_color"] = color
            notation += "#"
        else:
            next_state["stalemate"] = True
            next_state["draw"] = True
            next_state["draw_reason"] = "stalemate"
    elif opp_in_check:
        notation += "+"

    next_state["last_move"] = {
        "from": [fr, fc],
        "to": [tr, tc],
        "notation": notation,
        "piece": piece,
        "color": color,
    }
    next_state["move_history"].append(notation)

    # 50-move draw rule
    if not next_state["checkmate"] and not next_state["stalemate"] and next_state["halfmove_clock"] >= 100:
        next_state["draw"] = True
        next_state["draw_reason"] = "50-move rule"

    return next_state, None
