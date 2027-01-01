import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models import Message  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class RealtimeMessagingTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
            "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-chars-long",
            "REDIS_URL": "",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            **ephemeral_encryption_config(),
        })
        clear_all_presence()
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

    def test_realtime_personal_group_multisession_and_unauthorized_isolation(self):
        token_a, user_a = self._register_and_login("Alice", "alice@m2.test")
        token_b, user_b = self._register_and_login("Bob", "bob@m2.test")
        token_c, _user_c = self._register_and_login("Charlie", "charlie@m2.test")

        # Create personal conversation (Alice & Bob) and group (Alice & Bob)
        p_res = self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )
        personal_id = p_res.get_json()["conversation_id"]

        g_res = self.http_client.post(
            "/api/conversations/groups",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"name": "M2 Group", "member_ids": [user_b["id"]]},
        )
        group_id = g_res.get_json()["conversation_id"]

        # Connect 2 sessions for Alice, 1 for Bob, 1 for Charlie
        alice_s1 = socketio.test_client(self.app, auth={"token": token_a})
        alice_s2 = socketio.test_client(self.app, auth={"token": token_a})
        bob_s1 = socketio.test_client(self.app, auth={"token": token_b})
        charlie_s1 = socketio.test_client(self.app, auth={"token": token_c})

        # Drain initial "connected" events
        alice_s1.get_received()
        alice_s2.get_received()
        bob_s1.get_received()
        charlie_s1.get_received()

        # Alice sends personal message (even attempting spoofed sender_id must be ignored)
        ack = alice_s1.emit(
            "send_message",
            {
                "conversation_id": personal_id,
                "sender_id": user_b["id"],  # spoof attempt
                "content": "Hey Bob, live test!",
                "client_message_id": "cid-personal-1",
            },
            callback=True,
        )
        self.assertTrue(ack["success"])
        self.assertFalse(ack["duplicate"])
        self.assertEqual(ack["data"]["sender_id"], user_a["id"])
        self.assertEqual(ack["data"]["content"], "Hey Bob, live test!")

        # Bob and Alice's second session both receive new_message instantly
        alice1_events = [e for e in alice_s1.get_received() if e["name"] == "new_message"]
        bob_events = [e for e in bob_s1.get_received() if e["name"] == "new_message"]
        alice2_events = [e for e in alice_s2.get_received() if e["name"] == "new_message"]
        charlie_events = [e for e in charlie_s1.get_received() if e["name"] == "new_message"]

        self.assertEqual(len(alice1_events), 1)
        self.assertEqual(len(bob_events), 1)
        self.assertEqual(bob_events[0]["args"][0]["content"], "Hey Bob, live test!")
        self.assertEqual(len(alice2_events), 1)
        self.assertEqual(alice2_events[0]["args"][0]["id"], ack["data"]["id"])
        # Unauthorized Charlie receives nothing
        self.assertEqual(len(charlie_events), 0)

        # Duplicate client_message_id returns existing message without new DB row or broadcast
        dup_ack = alice_s1.emit(
            "send_message",
            {
                "conversation_id": personal_id,
                "content": "Hey Bob, live test!",
                "client_message_id": "cid-personal-1",
            },
            callback=True,
        )
        self.assertTrue(dup_ack["success"])
        self.assertTrue(dup_ack["duplicate"])
        self.assertEqual(dup_ack["data"]["id"], ack["data"]["id"])
        self.assertEqual(len([e for e in bob_s1.get_received() if e["name"] == "new_message"]), 0)

        # Unauthorized Charlie cannot send into private conversation
        unauth_send = charlie_s1.emit(
            "send_message",
            {"conversation_id": personal_id, "content": "Intruder"},
            callback=True,
        )
        self.assertFalse(unauth_send["success"])

        # Group message reaches Alice and Bob only
        grp_ack = bob_s1.emit(
            "send_message",
            {
                "conversation_id": group_id,
                "content": "Hello group!",
                "client_message_id": "cid-group-1",
            },
            callback=True,
        )
        self.assertTrue(grp_ack["success"])
        self.assertEqual(
            len([e for e in alice_s1.get_received() if e["name"] == "new_message"]),
            1,
        )
        self.assertEqual(
            len([e for e in charlie_s1.get_received() if e["name"] == "new_message"]),
            0,
        )

        # Verify persisted in DB & ordered
        with self.app.app_context():
            personal_rows = Message.query.filter_by(conversation_id=personal_id).all()
            self.assertEqual(len(personal_rows), 1)
            self.assertEqual(personal_rows[0].client_message_id, "cid-personal-1")

        # Real-time edit and delete synchronize to authorized members
        msg_id = ack["data"]["id"]
        edit_ack = alice_s1.emit(
            "edit_message",
            {
                "conversation_id": personal_id,
                "message_id": msg_id,
                "content": "Hey Bob, edited!",
            },
            callback=True,
        )
        self.assertTrue(edit_ack["success"])
        self.assertIsNotNone(edit_ack["data"]["updated_at"])

        bob_edits = [e for e in bob_s1.get_received() if e["name"] == "message_updated"]
        self.assertEqual(len(bob_edits), 1)
        self.assertEqual(bob_edits[0]["args"][0]["content"], "Hey Bob, edited!")

        # Bob cannot delete Alice's message
        bob_del_fail = bob_s1.emit(
            "delete_message",
            {"conversation_id": personal_id, "message_id": msg_id},
            callback=True,
        )
        self.assertFalse(bob_del_fail["success"])

        del_ack = alice_s1.emit(
            "delete_message",
            {"conversation_id": personal_id, "message_id": msg_id},
            callback=True,
        )
        self.assertTrue(del_ack["success"])
        bob_deletes = [e for e in bob_s1.get_received() if e["name"] == "message_deleted"]
        self.assertEqual(len(bob_deletes), 1)
        self.assertEqual(bob_deletes[0]["args"][0]["id"], msg_id)

        # REST history reflects deletion
        hist = self.http_client.get(
            f"/api/conversations/{personal_id}/messages",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        self.assertEqual(hist.get_json()["total_messages"], 0)

        alice_s1.disconnect()
        alice_s2.disconnect()
        bob_s1.disconnect()
        charlie_s1.disconnect()

    def test_rest_send_idempotency_and_socket_broadcast(self):
        token_a, _user_a = self._register_and_login("Alice", "alice2@m2.test")
        token_b, user_b = self._register_and_login("Bob", "bob2@m2.test")

        p_res = self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )
        conv_id = p_res.get_json()["conversation_id"]

        bob_s1 = socketio.test_client(self.app, auth={"token": token_b})
        bob_s1.get_received()

        # Send via REST with client_message_id -> broadcasts to Bob via Socket.IO
        r1 = self.http_client.post(
            f"/api/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"content": "From REST", "client_message_id": "rest-cid-1"},
        )
        self.assertEqual(r1.status_code, 201)
        self.assertFalse(r1.get_json()["duplicate"])

        bob_msgs = [e for e in bob_s1.get_received() if e["name"] == "new_message"]
        self.assertEqual(len(bob_msgs), 1)
        self.assertEqual(bob_msgs[0]["args"][0]["content"], "From REST")

        # Resubmit same client_message_id via REST -> idempotent 200, no duplicate row or broadcast
        r2 = self.http_client.post(
            f"/api/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"content": "From REST", "client_message_id": "rest-cid-1"},
        )
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(r2.get_json()["duplicate"])
        self.assertEqual(r2.get_json()["data"]["id"], r1.get_json()["data"]["id"])
        self.assertEqual(len([e for e in bob_s1.get_received() if e["name"] == "new_message"]), 0)

        bob_s1.disconnect()


if __name__ == "__main__":
    unittest.main()
