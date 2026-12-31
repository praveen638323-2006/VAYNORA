import json
import secrets
import threading
from datetime import datetime, timezone

from services.game_engines.chess_engine import apply_chess_move, initial_chess_state
from services.game_engines.connect_four_engine import (
    apply_connect_four_move,
    initial_connect_four_state,
)
from services.game_engines.memory_match_engine import (
    apply_memory_match_flip,
    initial_memory_match_state,
)
from services.game_engines.snake_ladder_engine import (
    apply_snake_ladder_roll,
    initial_snake_ladder_state,
)

_games_lock = threading.RLock()
_sessions = {}

SUPPORTED_GAME_TYPES = frozenset({
    "tic-tac-toe",
    "rock-paper-scissors",
    "chess",
    "connect-four",
    "snake-ladder",
    "memory-match",
})

_TTT_WIN_LINES = (
    (0, 1, 2), (3, 4, 5), (6, 7, 8),
    (0, 3, 6), (1, 4, 7), (2, 5, 8),
    (0, 4, 8), (2, 4, 6),
)
_RPS_CHOICES = frozenset({"rock", "paper", "scissors"})
_RPS_BEATS = {"rock": "scissors", "paper": "rock", "scissors": "paper"}

_SNAKE_COLORS = ["#8B5CF6", "#22D3EE", "#10B981", "#F59E0B"]


def clear_all_games():
    with _games_lock:
        _sessions.clear()


def _max_players_for(game_type, options=None):
    if game_type == "snake-ladder":
        requested = (options or {}).get("max_players", 4)
        try:
            n = int(requested)
        except (TypeError, ValueError):
            n = 4
        return max(2, min(4, n))
    return 2


def _initial_state(game_type, player_ids=None, options=None):
    pids = list(player_ids or [])
    if game_type == "tic-tac-toe":
        return {"board": [None] * 9, "winner": None, "draw": False, "winning_line": None}
    if game_type == "rock-paper-scissors":
        return {
            "round": 1,
            "choices": {},
            "last_round": None,
            "scores": {str(pid): 0 for pid in pids},
        }
    if game_type == "chess":
        clock_ms = (options or {}).get("clock_ms", 10 * 60 * 1000)
        try:
            clock_ms = max(60 * 1000, min(60 * 60 * 1000, int(clock_ms)))
        except (TypeError, ValueError):
            clock_ms = 10 * 60 * 1000
        return initial_chess_state(clock_ms=clock_ms)
    if game_type == "connect-four":
        return initial_connect_four_state()
    if game_type == "snake-ladder":
        return initial_snake_ladder_state(pids)
    if game_type == "memory-match":
        difficulty = str((options or {}).get("difficulty") or "medium").lower()
        return initial_memory_match_state(pids, difficulty=difficulty)
    return {}


def _public_snapshot(session):
    """Return a player-safe snapshot without revealing unrevealed RPS picks or face-down memory cards."""
    state = dict(session["state"])
    if session["game_type"] == "rock-paper-scissors":
        choices = state.get("choices") or {}
        if len(choices) < 2:
            state["picked_users"] = list(choices.keys())
            state["choices"] = {}
    elif session["game_type"] == "memory-match":
        deck = state.get("deck") or []
        visible = set(state.get("matched") or [])
        visible.update(state.get("flipped") or [])
        visible.update(state.get("pending_hide") or [])
        state["cards"] = [
            deck[idx] if idx in visible else None for idx in range(len(deck))
        ]
        state.pop("deck", None)

    return {
        "game_id": session["game_id"],
        "game_type": session["game_type"],
        "host_id": session["host_id"],
        "max_players": session.get("max_players", 2),
        "options": dict(session.get("options") or {}),
        "players": [dict(p) for p in session["players"]],
        "turn_user_id": session["turn_user_id"],
        "status": session["status"],
        "state": state,
        "created_at": session["created_at"],
        "started_at": session.get("started_at"),
        "finished_at": session.get("finished_at"),
        "persisted": bool(session.get("persisted", False)),
    }


def _symbol_for_slot(game_type, slot_index):
    if game_type == "chess":
        return "w" if slot_index == 0 else "b"
    if game_type == "connect-four":
        return "R" if slot_index == 0 else "Y"
    if game_type == "snake-ladder":
        return _SNAKE_COLORS[slot_index % len(_SNAKE_COLORS)]
    return "X" if slot_index == 0 else "O"


def create_game_session(game_type, host_user, invited_user_id=None, options=None):
    if game_type not in SUPPORTED_GAME_TYPES:
        return None, "Unsupported game type."

    opts = dict(options) if isinstance(options, dict) else {}
    max_players = _max_players_for(game_type, opts)
    game_id = secrets.token_hex(4).upper()
    now_iso = datetime.now(timezone.utc).isoformat()
    host_id = int(host_user.id)

    session = {
        "game_id": game_id,
        "game_type": game_type,
        "host_id": host_id,
        "invited_user_id": int(invited_user_id) if invited_user_id else None,
        "max_players": max_players,
        "options": opts,
        "players": [
            {
                "id": host_id,
                "full_name": host_user.full_name,
                "profile_picture": getattr(host_user, "profile_picture", None),
                "symbol": _symbol_for_slot(game_type, 0),
                "ready": True,
                "connected": True,
            }
        ],
        "turn_user_id": host_id,
        "status": "waiting",
        "state": _initial_state(game_type, [host_id], opts),
        "created_at": now_iso,
        "started_at": None,
        "finished_at": None,
        "persisted": False,
    }
    with _games_lock:
        _sessions[game_id] = session
        return _public_snapshot(session), None


def join_game_session(game_id, user):
    gid = str(game_id or "").strip().upper()
    uid = int(user.id)
    with _games_lock:
        session = _sessions.get(gid)
        if not session:
            return None, "Game session not found."
        if session["invited_user_id"] and uid not in (session["host_id"], session["invited_user_id"]):
            return None, "You are not invited to this game session."

        existing = next((p for p in session["players"] if p["id"] == uid), None)
        if existing:
            existing["connected"] = True
            return _public_snapshot(session), None

        max_p = session.get("max_players", 2)
        if len(session["players"]) >= max_p:
            return None, "This game session is already full."
        if session["status"] == "active" and session["game_type"] != "snake-ladder":
            return None, "This game is already in progress."

        slot_idx = len(session["players"])
        session["players"].append(
            {
                "id": uid,
                "full_name": user.full_name,
                "profile_picture": getattr(user, "profile_picture", None),
                "symbol": _symbol_for_slot(session["game_type"], slot_idx),
                "ready": True,
                "connected": True,
            }
        )

        if session["game_type"] == "snake-ladder":
            session["state"]["positions"][str(uid)] = 1
            if len(session["players"]) >= 2 and session["status"] == "waiting":
                session["status"] = "active"
                session["started_at"] = datetime.now(timezone.utc).isoformat()
        elif len(session["players"]) == 2 and session["status"] == "waiting":
            session["status"] = "active"
            session["started_at"] = datetime.now(timezone.utc).isoformat()
            pids = [p["id"] for p in session["players"]]
            if session["game_type"] in ("rock-paper-scissors", "memory-match"):
                session["state"]["scores"] = {str(pid): 0 for pid in pids}

        return _public_snapshot(session), None


def toggle_player_ready(game_id, user_id, ready=True):
    gid = str(game_id or "").strip().upper()
    uid = int(user_id)
    with _games_lock:
        session = _sessions.get(gid)
        if not session:
            return None, "Game session not found."
        player = next((p for p in session["players"] if p["id"] == uid), None)
        if not player:
            return None, "You are not a participant in this game."
        player["ready"] = bool(ready)
        return _public_snapshot(session), None


def start_game_session(game_id, user_id):
    gid = str(game_id or "").strip().upper()
    uid = int(user_id)
    with _games_lock:
        session = _sessions.get(gid)
        if not session:
            return None, "Game session not found."
        if session["host_id"] != uid:
            return None, "Only the room host can start the match."
        if len(session["players"]) < 2:
            return None, "Need at least 2 players to start."
        session["status"] = "active"
        session["started_at"] = datetime.now(timezone.utc).isoformat()
        session["turn_user_id"] = session["players"][0]["id"]
        return _public_snapshot(session), None


def mark_player_connection(user_id, connected):
    uid = int(user_id)
    updated = []
    with _games_lock:
        for session in _sessions.values():
            for p in session["players"]:
                if p["id"] == uid and p.get("connected") != bool(connected):
                    p["connected"] = bool(connected)
                    updated.append(_public_snapshot(session))
    return updated


def get_game_session(game_id):
    gid = str(game_id or "").strip().upper()
    with _games_lock:
        session = _sessions.get(gid)
        return _public_snapshot(session) if session else None


def get_active_sessions_for_user(user_id):
    uid = int(user_id)
    with _games_lock:
        result = []
        for session in _sessions.values():
            if session["status"] in ("waiting", "active") and any(p["id"] == uid for p in session["players"]):
                result.append(_public_snapshot(session))
        return result


def _advance_turn(session, current_uid):
    players = session["players"]
    if not players:
        return
    idx = next((i for i, p in enumerate(players) if p["id"] == current_uid), 0)
    session["turn_user_id"] = players[(idx + 1) % len(players)]["id"]


def apply_game_move(game_id, user_id, move_data):
    gid = str(game_id or "").strip().upper()
    uid = int(user_id)
    move = move_data if isinstance(move_data, dict) else {}

    with _games_lock:
        session = _sessions.get(gid)
        if not session:
            return None, "Game session not found."
        if session["status"] != "active":
            return None, "Game is not active."
        player = next((p for p in session["players"] if p["id"] == uid), None)
        if not player:
            return None, "You are not a participant in this game."

        gtype = session["game_type"]

        if gtype == "tic-tac-toe":
            if session["turn_user_id"] != uid:
                return None, "It is not your turn."
            index = move.get("index")
            if isinstance(index, bool) or not isinstance(index, int) or not (0 <= index <= 8):
                return None, "Invalid board position."
            board = session["state"]["board"]
            if board[index] is not None:
                return None, "That cell is already occupied."

            board[index] = player["symbol"]
            winner = None
            winning_line = None
            for a, b, c in _TTT_WIN_LINES:
                if board[a] and board[a] == board[b] == board[c]:
                    winner = uid
                    winning_line = [a, b, c]
                    break

            if winner is not None:
                session["state"]["winner"] = winner
                session["state"]["winning_line"] = winning_line
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            elif all(cell is not None for cell in board):
                session["state"]["draw"] = True
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            else:
                _advance_turn(session, uid)
            return _public_snapshot(session), None

        if gtype == "rock-paper-scissors":
            choice = str(move.get("choice") or "").strip().lower()
            if choice not in _RPS_CHOICES:
                return None, "Choice must be rock, paper, or scissors."
            choices = session["state"]["choices"]
            if str(uid) in choices:
                return None, "You have already submitted your choice for this round."

            choices[str(uid)] = choice
            if len(choices) == 2:
                p1, p2 = session["players"][0]["id"], session["players"][1]["id"]
                c1, c2 = choices[str(p1)], choices[str(p2)]
                if c1 == c2:
                    round_winner = None
                elif _RPS_BEATS[c1] == c2:
                    round_winner = p1
                    session["state"]["scores"][str(p1)] = session["state"]["scores"].get(str(p1), 0) + 1
                else:
                    round_winner = p2
                    session["state"]["scores"][str(p2)] = session["state"]["scores"].get(str(p2), 0) + 1

                session["state"]["last_round"] = {
                    "round": session["state"]["round"],
                    "choices": {str(p1): c1, str(p2): c2},
                    "winner_id": round_winner,
                }
                session["state"]["round"] += 1
                session["state"]["choices"] = {}
            return _public_snapshot(session), None

        if gtype == "chess":
            action = str(move.get("action") or "move").lower()
            state = session["state"]
            if action == "resign":
                if session.get("status") == "finished":
                    return None, "Game is already over."
                opp = next(p for p in session["players"] if p["id"] != uid)
                state["winner"] = opp["id"]
                state["winner_color"] = opp["symbol"]
                state["resigned"] = True
                state["resigned_color"] = player["symbol"]
                state["termination_reason"] = "resignation"
                state["checkmate"] = False
                state["draw_reason"] = None
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
                return _public_snapshot(session), None
            if action == "offer_draw":
                state["draw_offer_by"] = uid
                return _public_snapshot(session), None
            if action == "accept_draw":
                if not state.get("draw_offer_by") or state["draw_offer_by"] == uid:
                    return None, "No draw offer to accept."
                state["draw"] = True
                state["draw_reason"] = "agreement"
                state["draw_offer_by"] = None
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
                return _public_snapshot(session), None
            if action == "decline_draw":
                state["draw_offer_by"] = None
                return _public_snapshot(session), None

            if session["turn_user_id"] != uid:
                return None, "It is not your turn."
            fr = move.get("from_row")
            fc = move.get("from_col")
            tr = move.get("to_row")
            tc = move.get("to_col")
            if not all(isinstance(v, int) and not isinstance(v, bool) for v in (fr, fc, tr, tc)):
                return None, "Invalid chess move coordinates."

            next_state, err = apply_chess_move(state, fr, fc, tr, tc, move.get("promotion"))
            if err:
                return None, err
            session["state"] = next_state
            if next_state.get("checkmate"):
                next_state["winner"] = uid
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            elif next_state.get("stalemate") or next_state.get("draw"):
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            else:
                _advance_turn(session, uid)
            return _public_snapshot(session), None

        if gtype == "connect-four":
            if session["turn_user_id"] != uid:
                return None, "It is not your turn."
            col = move.get("col")
            next_state, err = apply_connect_four_move(session["state"], col, player["symbol"])
            if err:
                return None, err
            session["state"] = next_state
            if next_state.get("winner_symbol"):
                next_state["winner"] = uid
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            elif next_state.get("draw"):
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            else:
                _advance_turn(session, uid)
            return _public_snapshot(session), None

        if gtype == "snake-ladder":
            if session["turn_user_id"] != uid:
                return None, "It is not your turn."
            next_state, err = apply_snake_ladder_roll(
                session["state"],
                uid,
                player_name=player.get("full_name") or "Player",
            )
            if err:
                return None, err
            session["state"] = next_state
            if next_state.get("winner") is not None:
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            else:
                _advance_turn(session, uid)
            return _public_snapshot(session), None

        if gtype == "memory-match":
            if session["turn_user_id"] != uid:
                return None, "It is not your turn."
            card_index = move.get("card_index")
            pids = [p["id"] for p in session["players"]]
            next_state, keep_turn, err = apply_memory_match_flip(
                session["state"], uid, card_index, pids
            )
            if err:
                return None, err
            session["state"] = next_state
            if next_state.get("winner") is not None or next_state.get("draw"):
                session["status"] = "finished"
                session["finished_at"] = datetime.now(timezone.utc).isoformat()
            elif not keep_turn:
                _advance_turn(session, uid)
            return _public_snapshot(session), None

        return None, "Unsupported game type."


def rematch_game_session(game_id, user_id):
    gid = str(game_id or "").strip().upper()
    uid = int(user_id)
    with _games_lock:
        session = _sessions.get(gid)
        if not session:
            return None, "Game session not found."
        if not any(p["id"] == uid for p in session["players"]):
            return None, "You are not a participant in this game."
        if len(session["players"]) < 2:
            return None, "Waiting for opponent to join."

        pids = [p["id"] for p in session["players"]]
        session["state"] = _initial_state(session["game_type"], pids, session.get("options"))
        session["status"] = "active"
        session["turn_user_id"] = session["players"][0]["id"]
        session["started_at"] = datetime.now(timezone.utc).isoformat()
        session["finished_at"] = None
        session["persisted"] = False
        return _public_snapshot(session), None


def leave_game_session(game_id, user_id):
    gid = str(game_id or "").strip().upper()
    uid = int(user_id)
    with _games_lock:
        session = _sessions.get(gid)
        if not session:
            return None
        if not any(p["id"] == uid for p in session["players"]):
            return None
        _sessions.pop(gid, None)
        session["status"] = "ended"
        return _public_snapshot(session)


def record_completed_match(game_snapshot):
    """Persist a finished multiplayer match and unlock real achievements safely."""
    if not game_snapshot or game_snapshot.get("status") != "finished":
        return False

    gid = game_snapshot.get("game_id")
    with _games_lock:
        raw = _sessions.get(gid)
        if raw and raw.get("persisted"):
            return False
        if raw:
            raw["persisted"] = True

    try:
        from extensions import db
        from models.game_stats import GameAchievement, GameMatch, GameMatchParticipant

        state = game_snapshot.get("state") or {}
        winner_id = state.get("winner")
        is_draw = bool(state.get("draw") or winner_id is None)
        move_history = state.get("move_history") or []
        moves_count = int(state.get("moves") or len(move_history) or 0)

        started_iso = game_snapshot.get("started_at") or game_snapshot.get("created_at")
        finished_iso = game_snapshot.get("finished_at")
        duration = 0
        try:
            if started_iso and finished_iso:
                t0 = datetime.fromisoformat(started_iso.replace("Z", "+00:00"))
                t1 = datetime.fromisoformat(finished_iso.replace("Z", "+00:00"))
                duration = max(0, int((t1 - t0).total_seconds()))
        except Exception:
            duration = 0

        match = GameMatch(
            game_id=str(gid or "UNKNOWN")[:32],
            game_type=str(game_snapshot.get("game_type") or "unknown")[:40],
            mode="multiplayer",
            status="finished",
            winner_user_id=int(winner_id) if winner_id is not None else None,
            is_draw=is_draw,
            moves_count=moves_count,
            duration_seconds=duration,
            metadata_json=json.dumps({"players": len(game_snapshot.get("players") or [])}),
        )
        db.session.add(match)
        db.session.flush()

        scores_map = state.get("scores") or {}
        for p in game_snapshot.get("players") or []:
            pid = int(p["id"])
            if is_draw:
                res = "draw"
            elif winner_id is not None and int(winner_id) == pid:
                res = "win"
            else:
                res = "loss"
            part_score = int(scores_map.get(str(pid), 0)) if isinstance(scores_map, dict) else 0
            db.session.add(
                GameMatchParticipant(
                    match_id=match.id,
                    user_id=pid,
                    result=res,
                    score=part_score,
                )
            )
            _maybe_unlock_achievements(pid, match.game_type, res, db, GameMatchParticipant, GameAchievement)

        db.session.commit()
        return True
    except Exception:
        try:
            from extensions import db
            db.session.rollback()
        except Exception:
            pass
        return False


def _maybe_unlock_achievements(user_id, game_type, result, db, GameMatchParticipant, GameAchievement):
    existing = {
        row.achievement_key
        for row in GameAchievement.query.filter_by(user_id=user_id).all()
    }
    total_games = GameMatchParticipant.query.filter_by(user_id=user_id).count()
    total_wins = GameMatchParticipant.query.filter_by(user_id=user_id, result="win").count()

    candidates = []
    if total_games >= 1:
        candidates.append(("first_match", "First Match", "Completed your first game in VAYNORA Game Zone.", None))
    if result == "win" and total_wins >= 1:
        candidates.append(("first_win", "First Victory", "Won your first multiplayer match.", None))
    if total_wins >= 5:
        candidates.append(("five_wins", "Rising Champion", "Won 5 matches in Game Zone.", None))
    if total_games >= 10:
        candidates.append(("ten_matches", "Dedicated Gamer", "Played 10 matches in Game Zone.", None))
    if result == "win" and game_type == "chess":
        candidates.append(("chess_master_1", "Checkmate!", "Won a Chess match.", "chess"))
    if result == "win" and game_type == "connect-four":
        candidates.append(("connect4_win_1", "Four in a Row", "Won a Connect Four match.", "connect-four"))
    if result == "win" and game_type == "snake-ladder":
        candidates.append(("snake_ladder_win_1", "Summit Climber", "Reached 100 in Snake & Ladder.", "snake-ladder"))
    if result == "win" and game_type == "memory-match":
        candidates.append(("memory_win_1", "Sharp Mind", "Won a Memory Match game.", "memory-match"))

    for key, title, desc, gtype in candidates:
        if key not in existing:
            db.session.add(
                GameAchievement(
                    user_id=user_id,
                    achievement_key=key,
                    title=title,
                    description=desc,
                    game_type=gtype,
                )
            )
