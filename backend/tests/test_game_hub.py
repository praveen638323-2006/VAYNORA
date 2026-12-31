import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from services.game_service import clear_all_games  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class GameHubTestCase(unittest.TestCase):
    def setUp(self):
        clear_all_games()
        clear_all_presence()
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "gamehub-test-secret-key-at-least-32-chars",
            "JWT_SECRET_KEY": "gamehub-test-jwt-secret-key-at-least-32-c",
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
        self.http_client.post("/api/auth/register", json={
            "full_name": name,
            "email": email,
            "password": "Password123!",
        })
        res = self.http_client.post("/api/auth/login", json={
            "email": email,
            "password": "Password123!",
        })
        data = res.get_json()
        return data["access_token"], data["user"]

    def test_tictactoe_and_rps_multiplayer_sync_and_validation(self):
        tok_a, user_a = self._register_and_login("Alice", "alice.game@vaynora.test")
        tok_b, user_b = self._register_and_login("Bob", "bob.game@vaynora.test")
        tok_e, _user_e = self._register_and_login("Eve", "eve.game@vaynora.test")

        cli_a = socketio.test_client(self.app, auth={"token": tok_a})
        cli_b = socketio.test_client(self.app, auth={"token": tok_b})
        cli_e = socketio.test_client(self.app, auth={"token": tok_e})

        # 1. Tic-Tac-Toe
        created = cli_a.emit(
            "game:create",
            {"game_type": "tic-tac-toe", "invited_user_id": user_b["id"]},
            callback=True,
        )
        self.assertTrue(created["success"])
        gid = created["game"]["game_id"]

        # Unauthorized Eve blocked from joining invited game
        self.assertFalse(cli_e.emit("game:join", {"game_id": gid}, callback=True)["success"])

        joined = cli_b.emit("game:join", {"game_id": gid}, callback=True)
        self.assertTrue(joined["success"])
        self.assertEqual(joined["game"]["status"], "active")

        # Out-of-turn move blocked
        self.assertFalse(cli_b.emit("game:move", {"game_id": gid, "move": {"index": 0}}, callback=True)["success"])

        # Alice plays 0, Bob plays 3, Alice plays 1, Bob plays 4, Alice plays 2 -> Alice wins!
        self.assertTrue(cli_a.emit("game:move", {"game_id": gid, "move": {"index": 0}}, callback=True)["success"])
        # Duplicate cell rejected
        self.assertFalse(cli_b.emit("game:move", {"game_id": gid, "move": {"index": 0}}, callback=True)["success"])
        self.assertTrue(cli_b.emit("game:move", {"game_id": gid, "move": {"index": 3}}, callback=True)["success"])
        self.assertTrue(cli_a.emit("game:move", {"game_id": gid, "move": {"index": 1}}, callback=True)["success"])
        self.assertTrue(cli_b.emit("game:move", {"game_id": gid, "move": {"index": 4}}, callback=True)["success"])
        win = cli_a.emit("game:move", {"game_id": gid, "move": {"index": 2}}, callback=True)
        self.assertTrue(win["success"])
        self.assertEqual(win["game"]["status"], "finished")
        self.assertEqual(win["game"]["state"]["winner"], user_a["id"])

        # Rematch resets board cleanly
        rematch = cli_a.emit("game:rematch", {"game_id": gid}, callback=True)
        self.assertTrue(rematch["success"])
        self.assertEqual(rematch["game"]["status"], "active")
        self.assertTrue(all(cell is None for cell in rematch["game"]["state"]["board"]))

        # 2. Rock Paper Scissors (hidden choice until both pick)
        rps = cli_a.emit("game:create", {"game_type": "rock-paper-scissors"}, callback=True)
        rid = rps["game"]["game_id"]
        self.assertTrue(cli_b.emit("game:join", {"game_id": rid}, callback=True)["success"])

        pick_a = cli_a.emit("game:move", {"game_id": rid, "move": {"choice": "rock"}}, callback=True)
        self.assertTrue(pick_a["success"])
        self.assertEqual(pick_a["game"]["state"]["choices"], {})
        # Duplicate submission in same round rejected
        self.assertFalse(cli_a.emit("game:move", {"game_id": rid, "move": {"choice": "paper"}}, callback=True)["success"])

        pick_b = cli_b.emit("game:move", {"game_id": rid, "move": {"choice": "scissors"}}, callback=True)
        self.assertTrue(pick_b["success"])
        self.assertEqual(pick_b["game"]["state"]["last_round"]["winner_id"], user_a["id"])
        self.assertEqual(pick_b["game"]["state"]["scores"][str(user_a["id"])], 1)

        cli_a.disconnect()
        cli_b.disconnect()
        cli_e.disconnect()


if __name__ == "__main__":
    unittest.main()
