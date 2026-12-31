import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models import ConversationMember, MessageReceipt, User  # noqa: E402
from services.presence_service import clear_all_presence, is_user_online  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class PresenceAndInteractionTestCase(unittest.TestCase):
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

    def test_multisession_presence_last_seen_and_peer_scoping(self):
        token_a, user_a = self._register_and_login("Alice", "alice@m3.test")
        token_b, user_b = self._register_and_login("Bob", "bob@m3.test")
        token_d, _user_d = self._register_and_login("Diana", "diana@m3.test")

        # Alice & Bob share a chat; Diana shares NO conversation with Alice
        self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )

        bob_s1 = socketio.test_client(self.app, auth={"token": token_b})
        diana_s1 = socketio.test_client(self.app, auth={"token": token_d})
        bob_s1.get_received()
        diana_s1.get_received()

        # Alice connects session 1 -> Bob gets online update, Diana does NOT
        alice_s1 = socketio.test_client(self.app, auth={"token": token_a})
        self.assertTrue(is_user_online(user_a["id"]))

        bob_presence = [e for e in bob_s1.get_received() if e["name"] == "presence_update"]
        diana_presence = [e for e in diana_s1.get_received() if e["name"] == "presence_update"]
        self.assertEqual(len(bob_presence), 1)
        self.assertTrue(bob_presence[0]["args"][0]["is_online"])
        self.assertEqual(len(diana_presence), 0)

        # Alice opens a 2nd session and closes session 1 -> Alice remains online
        alice_s2 = socketio.test_client(self.app, auth={"token": token_a})
        bob_s1.get_received()
        alice_s1.disconnect()

        self.assertTrue(is_user_online(user_a["id"]))
        bob_after_s1 = [e for e in bob_s1.get_received() if e["name"] == "presence_update"]
        self.assertEqual(len(bob_after_s1), 0)

        # Alice closes final session 2 -> Alice transitions offline and last_seen_at persists in DB
        alice_s2.disconnect()
        self.assertFalse(is_user_online(user_a["id"]))

        bob_offline = [e for e in bob_s1.get_received() if e["name"] == "presence_update"]
        self.assertEqual(len(bob_offline), 1)
        self.assertFalse(bob_offline[0]["args"][0]["is_online"])
        self.assertIsNotNone(bob_offline[0]["args"][0]["last_seen_at"])

        with self.app.app_context():
            db_alice = db.session.get(User, user_a["id"])
            self.assertIsNotNone(db_alice.last_seen_at)

        bob_s1.disconnect()
        diana_s1.disconnect()

    def test_typing_indicators_delivery_read_receipts_and_unread_sync(self):
        token_a, user_a = self._register_and_login("Alice", "alice2@m3.test")
        token_b, user_b = self._register_and_login("Bob", "bob2@m3.test")
        token_c, user_c = self._register_and_login("Charlie", "charlie2@m3.test")

        # Personal chat (Alice <-> Bob) and Group chat (Alice, Bob, Charlie)
        p_res = self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )
        personal_id = p_res.get_json()["conversation_id"]

        g_res = self.http_client.post(
            "/api/conversations/groups",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"name": "M3 Team", "member_ids": [user_b["id"], user_c["id"]]},
        )
        group_id = g_res.get_json()["conversation_id"]

        # Alice is online; Bob is offline initially
        alice_s1 = socketio.test_client(self.app, auth={"token": token_a})
        charlie_s1 = socketio.test_client(self.app, auth={"token": token_c})
        alice_s1.get_received()
        charlie_s1.get_received()

        # Alice sends a personal message while Bob is offline -> delivery_status == "sent"
        send_ack = alice_s1.emit(
            "send_message",
            {
                "conversation_id": personal_id,
                "content": "Are you around?",
                "client_message_id": "m3-cid-1",
            },
            callback=True,
        )
        self.assertTrue(send_ack["success"])
        self.assertEqual(send_ack["data"]["delivery_status"], "sent")
        msg_id = send_ack["data"]["id"]

        # Unauthorized Charlie cannot emit typing in personal chat
        bad_typing = charlie_s1.emit(
            "typing",
            {"conversation_id": personal_id, "is_typing": True},
            callback=True,
        )
        self.assertFalse(bad_typing["success"])

        # Bob connects with TWO sessions -> Alice receives "messages_delivered", Bob sees unread_count == 1
        bob_s1 = socketio.test_client(self.app, auth={"token": token_b})
        bob_s2 = socketio.test_client(self.app, auth={"token": token_b})
        bob_s1.get_received()
        bob_s2.get_received()

        delivered_events = [e for e in alice_s1.get_received() if e["name"] == "messages_delivered"]
        self.assertEqual(len(delivered_events), 1)
        self.assertIn(msg_id, delivered_events[0]["args"][0]["message_ids"])

        convs_b = self.http_client.get(
            "/api/conversations/",
            headers={"Authorization": f"Bearer {token_b}"},
        ).get_json()["conversations"]
        personal_conv_b = next(c for c in convs_b if c["conversation_id"] == personal_id)
        self.assertEqual(personal_conv_b["unread_count"], 1)
        self.assertEqual(personal_conv_b["last_message"]["content"], "Are you around?")

        # Typing indicator in group chat reaches Alice & Charlie, and disconnects clear stale typing
        alice_s1.get_received()
        charlie_s1.get_received()
        typing_ack = bob_s1.emit(
            "typing",
            {"conversation_id": group_id, "is_typing": True},
            callback=True,
        )
        self.assertTrue(typing_ack["success"])
        alice_typing = [e for e in alice_s1.get_received() if e["name"] == "user_typing"]
        charlie_typing = [e for e in charlie_s1.get_received() if e["name"] == "user_typing"]
        self.assertEqual(len(alice_typing), 1)
        self.assertTrue(alice_typing[0]["args"][0]["is_typing"])
        self.assertEqual(alice_typing[0]["args"][0]["user_id"], user_b["id"])
        self.assertEqual(len(charlie_typing), 1)

        # Bob disconnects session 1 while typing -> typing stops automatically
        bob_s1.disconnect()
        alice_stop_typing = [e for e in alice_s1.get_received() if e["name"] == "user_typing"]
        self.assertEqual(len(alice_stop_typing), 1)
        self.assertFalse(alice_stop_typing[0]["args"][0]["is_typing"])

        # Bob marks personal conversation read on session 2 -> Alice receives messages_read with read_at,
        # Bob's unread_count becomes 0, and DB persists both MessageReceipt and ConversationMember cursor
        bob_s1_new = socketio.test_client(self.app, auth={"token": token_b})
        bob_s1_new.get_received()
        bob_s2.get_received()

        read_ack = bob_s2.emit(
            "mark_read",
            {"conversation_id": personal_id, "up_to_message_id": msg_id},
            callback=True,
        )
        self.assertTrue(read_ack["success"])
        self.assertEqual(read_ack["data"]["unread_count"], 0)
        self.assertIn(msg_id, read_ack["data"]["message_ids"])

        alice_reads = [e for e in alice_s1.get_received() if e["name"] == "messages_read"]
        self.assertEqual(len(alice_reads), 1)
        self.assertEqual(alice_reads[0]["args"][0]["reader_id"], user_b["id"])
        self.assertIsNotNone(alice_reads[0]["args"][0]["read_at"])

        bob_s1_unread = [e for e in bob_s1_new.get_received() if e["name"] == "unread_updated"]
        self.assertEqual(len(bob_s1_unread), 1)
        self.assertEqual(bob_s1_unread[0]["args"][0]["unread_count"], 0)

        # Verify persisted in DB & returned in GET /messages
        with self.app.app_context():
            receipt = MessageReceipt.query.filter_by(message_id=msg_id, user_id=user_b["id"]).first()
            self.assertIsNotNone(receipt)
            self.assertIsNotNone(receipt.delivered_at)
            self.assertIsNotNone(receipt.read_at)
            cm = ConversationMember.query.filter_by(conversation_id=personal_id, user_id=user_b["id"]).first()
            self.assertEqual(cm.last_read_message_id, msg_id)

        hist_a = self.http_client.get(
            f"/api/conversations/{personal_id}/messages",
            headers={"Authorization": f"Bearer {token_a}"},
        ).get_json()["messages"]
        self.assertEqual(hist_a[0]["delivery_status"], "read")
        self.assertEqual(len(hist_a[0]["read_by"]), 1)

        alice_s1.disconnect()
        bob_s1_new.disconnect()
        bob_s2.disconnect()
        charlie_s1.disconnect()


if __name__ == "__main__":
    unittest.main()
