import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models import User  # noqa: E402
from services.presence_service import get_online_user_ids, clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class SocketIOFoundationTestCase(unittest.TestCase):
    def setUp(self):
        clear_all_presence()
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
            "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-chars-long",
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
        clear_all_presence()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(self, full_name, email, password="Password123!"):
        self.http_client.post("/api/auth/register", json={
            "full_name": full_name,
            "email": email,
            "password": password,
        })
        res = self.http_client.post("/api/auth/login", json={
            "email": email,
            "password": password,
        })
        data = res.get_json()
        return data["access_token"], data["user"]

    def test_unauthenticated_and_invalid_jwt_socket_connections_rejected(self):
        client_no_auth = socketio.test_client(self.app)
        self.assertFalse(client_no_auth.is_connected())

        client_bad_token = socketio.test_client(
            self.app,
            auth={"token": "invalid.jwt.token"},
        )
        self.assertFalse(client_bad_token.is_connected())

    def test_inactive_user_socket_connection_rejected(self):
        token, user = self._register_and_login("Inactive", "inactive@vaynora.test")

        with self.app.app_context():
            u = db.session.get(User, user["id"])
            u.is_active = False
            db.session.commit()

        client = socketio.test_client(self.app, auth={"token": token})
        self.assertFalse(client.is_connected())

    def test_authenticated_connect_disconnect_and_multi_user_sessions(self):
        token_a, user_a = self._register_and_login("Alice", "alice@vaynora.test")
        token_b, user_b = self._register_and_login("Bob", "bob@vaynora.test")

        client_a = socketio.test_client(self.app, auth={"token": token_a})
        client_b = socketio.test_client(
            self.app,
            headers={"Authorization": f"Bearer {token_b}"},
        )

        self.assertTrue(client_a.is_connected())
        self.assertTrue(client_b.is_connected())

        received_a = client_a.get_received()
        connected_events_a = [e for e in received_a if e["name"] == "connected"]
        self.assertEqual(len(connected_events_a), 1)
        self.assertEqual(connected_events_a[0]["args"][0]["user"]["id"], user_a["id"])

        received_b = client_b.get_received()
        connected_events_b = [e for e in received_b if e["name"] == "connected"]
        self.assertEqual(len(connected_events_b), 1)
        self.assertEqual(connected_events_b[0]["args"][0]["user"]["id"], user_b["id"])

        self.assertIn(user_a["id"], get_online_user_ids())
        self.assertIn(user_b["id"], get_online_user_ids())

        client_a.disconnect()
        self.assertFalse(client_a.is_connected())
        self.assertNotIn(user_a["id"], get_online_user_ids())
        self.assertIn(user_b["id"], get_online_user_ids())

        client_b.disconnect()
        self.assertNotIn(user_b["id"], get_online_user_ids())

    def test_room_join_leave_and_unauthorized_access_prevention(self):
        token_a, user_a = self._register_and_login("Alice", "alice@vaynora.test")
        token_b, user_b = self._register_and_login("Bob", "bob@vaynora.test")
        token_c, _user_c = self._register_and_login("Charlie", "charlie@vaynora.test")

        # Create personal conversation between Alice and Bob (Charlie is NOT a member)
        conv_res = self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )
        conv_id = conv_res.get_json()["conversation_id"]

        # Create group between Alice and Bob (Charlie is NOT a member)
        grp_res = self.http_client.post(
            "/api/conversations/groups",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"name": "Alpha Group", "member_ids": [user_b["id"]]},
        )
        grp_id = grp_res.get_json()["conversation_id"]

        client_a = socketio.test_client(self.app, auth={"token": token_a})
        client_b = socketio.test_client(self.app, auth={"token": token_b})
        client_c = socketio.test_client(self.app, auth={"token": token_c})

        # Members join personal and group rooms cleanly
        ack_a = client_a.emit("join_conversation", {"conversation_id": conv_id}, callback=True)
        self.assertTrue(ack_a["success"])
        self.assertEqual(ack_a["room"], f"conversation:{conv_id}")

        ack_b = client_b.emit("join_conversation", {"conversation_id": grp_id}, callback=True)
        self.assertTrue(ack_b["success"])
        self.assertEqual(ack_b["room"], f"conversation:{grp_id}")

        # Charlie is denied access to both personal and group conversations
        deny_personal = client_c.emit("join_conversation", {"conversation_id": conv_id}, callback=True)
        self.assertFalse(deny_personal["success"])

        deny_group = client_c.emit("join_conversation", {"conversation_id": grp_id}, callback=True)
        self.assertFalse(deny_group["success"])

        c_errors = [e for e in client_c.get_received() if e["name"] == "socket_error"]
        self.assertEqual(len(c_errors), 2)

        # Invalid conversation IDs are rejected
        bad_id = client_a.emit("join_conversation", {"conversation_id": "abc"}, callback=True)
        self.assertFalse(bad_id["success"])

        missing_conv = client_a.emit("join_conversation", {"conversation_id": 99999}, callback=True)
        self.assertFalse(missing_conv["success"])

        # Leave room cleanly
        left_ack = client_a.emit("leave_conversation", {"conversation_id": conv_id}, callback=True)
        self.assertTrue(left_ack["success"])

        client_a.disconnect()
        client_b.disconnect()
        client_c.disconnect()


if __name__ == "__main__":
    unittest.main()
