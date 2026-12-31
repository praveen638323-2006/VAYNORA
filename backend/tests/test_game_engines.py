import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models.game_stats import GameAchievement, GameMatch  # noqa: E402
from services.game_engines.chess_engine import (  # noqa: E402
    apply_chess_move,
    get_legal_moves,
    initial_chess_state,
)
from services.game_engines.connect_four_engine import (  # noqa: E402
    apply_connect_four_move,
    initial_connect_four_state,
)
from services.game_engines.memory_match_engine import (  # noqa: E402
    apply_memory_match_flip,
    initial_memory_match_state,
)
from services.game_engines.snake_ladder_engine import (  # noqa: E402
    apply_snake_ladder_roll,
    initial_snake_ladder_state,
)
from services.game_service import clear_all_games  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class GameEnginesUnitTestCase(unittest.TestCase):
    def test_chess_fools_mate_and_illegal_move(self):
        s = initial_chess_state()
        # Illegal: pawn moving backwards
        bad, err = apply_chess_move(s, 6, 4, 7, 4)
        self.assertIsNone(bad)
        self.assertIsNotNone(err)

        # Fool's Mate: 1. f3 e5 2. g4 Qh4#
        s, _ = apply_chess_move(s, 6, 5, 5, 5)
        s, _ = apply_chess_move(s, 1, 4, 3, 4)
        s, _ = apply_chess_move(s, 6, 6, 4, 6)
        s, _ = apply_chess_move(s, 0, 3, 4, 7)
        self.assertTrue(s["in_check"])
        self.assertTrue(s["checkmate"])
        self.assertEqual(s["winner_color"], "b")

    def test_chess_castling_en_passant_promotion_stalemate(self):
        # Castling kingside
        s = initial_chess_state()
        s["board"][7][5] = None
        s["board"][7][6] = None
        s, err = apply_chess_move(s, 7, 4, 7, 6)
        self.assertIsNone(err)
        self.assertEqual(s["board"][7][6], "K")
        self.assertEqual(s["board"][7][5], "R")

        # En passant
        ep = initial_chess_state()
        ep["board"] = [[None] * 8 for _ in range(8)]
        ep["board"][7][4] = "K"
        ep["board"][0][4] = "k"
        ep["board"][3][4] = "P"  # White pawn on e5
        ep["board"][1][3] = "p"  # Black pawn on d7
        ep["turn"] = "b"
        ep, err = apply_chess_move(ep, 1, 3, 3, 3)  # Black d7-d5
        self.assertIsNone(err)
        self.assertEqual(ep["en_passant"], [2, 3])
        ep, err = apply_chess_move(ep, 3, 4, 2, 3)  # White exd6 e.p.
        self.assertIsNone(err)
        self.assertEqual(ep["board"][2][3], "P")
        self.assertIsNone(ep["board"][3][3])

        # Pawn promotion
        pr = initial_chess_state()
        pr["board"] = [[None] * 8 for _ in range(8)]
        pr["board"][7][4] = "K"
        pr["board"][0][7] = "k"
        pr["board"][1][0] = "P"
        pr, err = apply_chess_move(pr, 1, 0, 0, 0, promotion="q")
        self.assertIsNone(err)
        self.assertEqual(pr["board"][0][0], "Q")

        # Stalemate (classic Kf6/Qg6 vs Kh8)
        st = initial_chess_state()
        st["board"] = [[None] * 8 for _ in range(8)]
        st["board"][0][7] = "k"
        st["board"][2][5] = "K"
        st["board"][2][6] = "Q"
        st["turn"] = "b"
        self.assertEqual(len(get_legal_moves(st, "b")), 0)

    def test_connect_four_wins_and_draw(self):
        # Horizontal win
        s = initial_connect_four_state()
        for col in (0, 1, 2, 3):
            s, err = apply_connect_four_move(s, col, "R")
            self.assertIsNone(err)
        self.assertEqual(s["winner_symbol"], "R")

        # Vertical win
        s = initial_connect_four_state()
        for _ in range(4):
            s, err = apply_connect_four_move(s, 2, "Y")
            self.assertIsNone(err)
        self.assertEqual(s["winner_symbol"], "Y")

        # Diagonal win
        s = initial_connect_four_state()
        s, _ = apply_connect_four_move(s, 0, "R")
        s, _ = apply_connect_four_move(s, 1, "Y")
        s, _ = apply_connect_four_move(s, 1, "R")
        s, _ = apply_connect_four_move(s, 2, "Y")
        s, _ = apply_connect_four_move(s, 2, "Y")
        s, _ = apply_connect_four_move(s, 2, "R")
        s, _ = apply_connect_four_move(s, 3, "Y")
        s, _ = apply_connect_four_move(s, 3, "Y")
        s, _ = apply_connect_four_move(s, 3, "Y")
        s, _ = apply_connect_four_move(s, 3, "R")
        self.assertEqual(s["winner_symbol"], "R")

    def test_snake_and_ladder_rules(self):
        s = initial_snake_ladder_state([1, 2])
        # Cell 1 + roll 1 = cell 2 (ladder -> 38)
        s, err = apply_snake_ladder_roll(s, 1, "Alice", forced_dice=1)
        self.assertIsNone(err)
        self.assertEqual(s["positions"]["1"], 38)
        self.assertEqual(s["last_event"]["type"], "ladder")

        # Snake: put player at 97, roll 2 -> 99 (snake -> 80)
        s["positions"]["1"] = 97
        s, _ = apply_snake_ladder_roll(s, 1, "Alice", forced_dice=2)
        self.assertEqual(s["positions"]["1"], 80)
        self.assertEqual(s["last_event"]["type"], "snake")

        # Overshoot stays put
        s["positions"]["1"] = 98
        s, _ = apply_snake_ladder_roll(s, 1, "Alice", forced_dice=5)
        self.assertEqual(s["positions"]["1"], 98)
        self.assertEqual(s["last_event"]["type"], "overshoot")

        # Exact win at 100
        s, _ = apply_snake_ladder_roll(s, 1, "Alice", forced_dice=2)
        self.assertEqual(s["positions"]["1"], 100)
        self.assertEqual(s["winner"], 1)

    def test_memory_match_rules(self):
        s = initial_memory_match_state([1, 2], difficulty="easy")
        self.assertEqual(len(s["deck"]), 12)
        # Find a matching pair
        first_sym = s["deck"][0]
        pair_idx = next(i for i in range(1, 12) if s["deck"][i] == first_sym)
        s, keep, err = apply_memory_match_flip(s, 1, 0, [1, 2])
        self.assertIsNone(err)
        self.assertTrue(keep)
        # Same card rejected
        bad, _, err = apply_memory_match_flip(s, 1, 0, [1, 2])
        self.assertIsNone(bad)
        self.assertIsNotNone(err)
        s, keep, err = apply_memory_match_flip(s, 1, pair_idx, [1, 2])
        self.assertIsNone(err)
        self.assertTrue(keep)
        self.assertEqual(s["scores"]["1"], 1)


class GameZoneMultiplayerTestCase(unittest.TestCase):
    def setUp(self):
        clear_all_games()
        clear_all_presence()
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "gamezone-test-secret-key-at-least-32-chars",
            "JWT_SECRET_KEY": "gamezone-test-jwt-secret-key-at-least-32-c",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            **ephemeral_encryption_config(),
        })
        self.http_client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        clear_all_games()
        clear_all_presence()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(self, name, email):
        self.http_client.post("/api/auth/register", json={"full_name": name, "email": email, "password": "Password123!"})
        res = self.http_client.post("/api/auth/login", json={"email": email, "password": "Password123!"})
        data = res.get_json()
        return data["access_token"], data["user"]

    def test_chess_multiplayer_and_persistence(self):
        tok_a, user_a = self._register_and_login("Alice", "alice.gz@vaynora.test")
        tok_b, user_b = self._register_and_login("Bob", "bob.gz@vaynora.test")
        tok_e, _ = self._register_and_login("Eve", "eve.gz@vaynora.test")

        cli_a = socketio.test_client(self.app, auth={"token": tok_a})
        cli_b = socketio.test_client(self.app, auth={"token": tok_b})
        cli_e = socketio.test_client(self.app, auth={"token": tok_e})

        created = cli_a.emit("game:create", {"game_type": "chess", "invited_user_id": user_b["id"]}, callback=True)
        self.assertTrue(created["success"])
        gid = created["game"]["game_id"]

        # Unauthorized Eve blocked
        self.assertFalse(cli_e.emit("game:join", {"game_id": gid}, callback=True)["success"])

        joined = cli_b.emit("game:join", {"game_id": gid}, callback=True)
        self.assertTrue(joined["success"])
        self.assertEqual(joined["game"]["status"], "active")

        # Valid opening move e2-e4
        mv = cli_a.emit("game:move", {"game_id": gid, "move": {"action": "move", "from_row": 6, "from_col": 4, "to_row": 4, "to_col": 4}}, callback=True)
        self.assertTrue(mv["success"])
        # Bob resigns -> Alice wins and match persists
        resign = cli_b.emit("game:move", {"game_id": gid, "move": {"action": "resign"}}, callback=True)
        self.assertTrue(resign["success"])
        self.assertEqual(resign["game"]["status"], "finished")
        self.assertEqual(resign["game"]["state"]["winner"], user_a["id"])

        with self.app.app_context():
            self.assertEqual(GameMatch.query.count(), 1)
            self.assertTrue(GameAchievement.query.filter_by(user_id=user_a["id"], achievement_key="chess_master_1").first() is not None)

        # Summary API returns real stats
        summary = self.http_client.get("/api/games/summary", headers={"Authorization": f"Bearer {tok_a}"})
        self.assertEqual(summary.status_code, 200)
        self.assertEqual(summary.get_json()["stats"]["wins"], 1)

        cli_a.disconnect()
        cli_b.disconnect()
        cli_e.disconnect()


if __name__ == "__main__":
    unittest.main()
