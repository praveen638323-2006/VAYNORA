"""Complete Snake & Ladder (100-cell) rules engine."""
import random

LADDERS = {
    2: 38,
    7: 14,
    8: 31,
    15: 26,
    21: 42,
    28: 84,
    36: 44,
    51: 67,
    71: 91,
    78: 98,
    87: 94,
}

SNAKES = {
    16: 6,
    46: 25,
    49: 11,
    62: 19,
    64: 60,
    74: 53,
    89: 68,
    92: 88,
    95: 75,
    99: 80,
}

BOARD_SIZE = 100


def initial_snake_ladder_state(player_ids):
    return {
        "positions": {str(pid): 1 for pid in player_ids},
        "last_roll": None,
        "last_event": None,
        "winner": None,
        "move_history": [],
        "snakes": dict(SNAKES),
        "ladders": dict(LADDERS),
    }


def apply_snake_ladder_roll(state, player_id, player_name="Player", forced_dice=None):
    if state.get("winner") is not None:
        return None, "Game is already over."

    dice = forced_dice if forced_dice in (1, 2, 3, 4, 5, 6) else random.randint(1, 6)
    positions = dict(state["positions"])
    pid_str = str(player_id)
    start_pos = int(positions.get(pid_str, 1))
    tentative = start_pos + dice
    event = None

    if tentative > BOARD_SIZE:
        end_pos = start_pos
        event = {"type": "overshoot", "from": start_pos, "to": start_pos, "dice": dice}
    else:
        end_pos = tentative
        if end_pos in LADDERS:
            climbed = LADDERS[end_pos]
            event = {"type": "ladder", "from": end_pos, "to": climbed, "dice": dice}
            end_pos = climbed
        elif end_pos in SNAKES:
            slid = SNAKES[end_pos]
            event = {"type": "snake", "from": end_pos, "to": slid, "dice": dice}
            end_pos = slid
        else:
            event = {"type": "move", "from": start_pos, "to": end_pos, "dice": dice}

    positions[pid_str] = end_pos
    history = list(state.get("move_history") or [])
    entry = {
        "player_id": int(player_id),
        "player_name": player_name,
        "dice": dice,
        "from": start_pos,
        "to": end_pos,
        "event": event["type"],
    }
    history.append(entry)
    if len(history) > 80:
        history = history[-80:]

    winner = int(player_id) if end_pos == BOARD_SIZE else None

    return {
        "positions": positions,
        "last_roll": dice,
        "last_event": event,
        "winner": winner,
        "move_history": history,
        "snakes": dict(SNAKES),
        "ladders": dict(LADDERS),
    }, None
