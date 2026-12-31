"""Memory Match rules engine for multiplayer turn-based matches."""
import random

DIFFICULTY_PAIRS = {
    "easy": 6,    # 12 cards (4x3)
    "medium": 8,  # 16 cards (4x4)
    "hard": 12,   # 24 cards (6x4)
}

CARD_SYMBOLS = [
    "star", "heart", "moon", "sun", "bolt", "flame",
    "diamond", "crown", "music", "leaf", "anchor", "rocket",
]


def initial_memory_match_state(player_ids, difficulty="medium"):
    diff = difficulty if difficulty in DIFFICULTY_PAIRS else "medium"
    pairs = DIFFICULTY_PAIRS[diff]
    symbols = CARD_SYMBOLS[:pairs]
    deck = symbols + symbols
    random.shuffle(deck)
    return {
        "difficulty": diff,
        "deck": deck,
        "matched": [],
        "flipped": [],
        "pending_hide": [],
        "scores": {str(pid): 0 for pid in player_ids},
        "moves": 0,
        "winner": None,
        "draw": False,
        "last_action": None,
    }


def apply_memory_match_flip(state, player_id, card_index, player_ids):
    if state.get("winner") is not None or state.get("draw"):
        return None, False, "Game is already over."
    deck = state["deck"]
    if isinstance(card_index, bool) or not isinstance(card_index, int) or not (0 <= card_index < len(deck)):
        return None, False, "Invalid card index."
    matched = list(state["matched"])
    flipped = list(state["flipped"])

    if card_index in matched:
        return None, False, "That card is already matched."
    if card_index in flipped:
        return None, False, "That card is already flipped."

    next_state = dict(state)
    next_state["scores"] = dict(state["scores"])
    next_state["pending_hide"] = []
    flipped.append(card_index)
    keep_turn = True

    if len(flipped) == 2:
        a, b = flipped[0], flipped[1]
        next_state["moves"] = int(state.get("moves", 0)) + 1
        if deck[a] == deck[b]:
            matched.extend([a, b])
            pid_str = str(player_id)
            next_state["scores"][pid_str] = next_state["scores"].get(pid_str, 0) + 1
            next_state["last_action"] = {"type": "match", "indices": [a, b], "symbol": deck[a], "player_id": int(player_id)}
            flipped = []
            keep_turn = True
        else:
            next_state["last_action"] = {"type": "mismatch", "indices": [a, b], "player_id": int(player_id)}
            next_state["pending_hide"] = [a, b]
            flipped = []
            keep_turn = False
    else:
        next_state["last_action"] = {"type": "flip", "index": card_index, "player_id": int(player_id)}

    next_state["matched"] = matched
    next_state["flipped"] = flipped

    if len(matched) == len(deck):
        scores = next_state["scores"]
        p_scores = [(int(pid), scores.get(str(pid), 0)) for pid in player_ids]
        max_score = max(s for _p, s in p_scores)
        leaders = [p for p, s in p_scores if s == max_score]
        if len(leaders) == 1:
            next_state["winner"] = leaders[0]
        else:
            next_state["draw"] = True

    return next_state, keep_turn, None
