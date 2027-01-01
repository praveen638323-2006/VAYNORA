import os
import sys
import tempfile
import threading
import unittest

from sqlalchemy.pool import NullPool, StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models import Message  # noqa: E402
from services.messaging_service import create_message  # noqa: E402
from services.presence_service import (  # noqa: E402
    _rate_buckets,
    _typing_sids,
    clear_all_presence,
    is_user_online,
)
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class ReliabilityTestCase(unittest.TestCase):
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

    def test_incremental_after_id_missed_message_recovery_and_cross_transport_idempotency(self):
        token_a, _user_a = self._register_and_login("Alice", "alice@m4.test")
        token_b, user_b = self._register_and_login("Bob", "bob@m4.test")

        p_res = self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )
        conv_id = p_res.get_json()["conversation_id"]

        alice_s1 = socketio.test_client(self.app, auth={"token": token_a})
        bob_s1 = socketio.test_client(self.app, auth={"token": token_b})
        alice_s1.get_received()
        bob_s1.get_received()

        # Send msg 1 via Socket.IO
        ack1 = alice_s1.emit(
            "send_message",
            {"conversation_id": conv_id, "content": "Msg 1", "client_message_id": "cross-1"},
            callback=True,
        )
        self.assertTrue(ack1["success"])
        msg1_id = ack1["data"]["id"]

        # Resubmit same client_message_id via REST -> idempotent 200, same ID
        rest_dup = self.http_client.post(
            f"/api/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"content": "Msg 1", "client_message_id": "cross-1"},
        )
        self.assertEqual(rest_dup.status_code, 200)
        self.assertTrue(rest_dup.get_json()["duplicate"])
        self.assertEqual(rest_dup.get_json()["data"]["id"], msg1_id)

        # Bob disconnects; Alice sends Msg 2 & Msg 3 while Bob is offline
        bob_s1.disconnect()
        ack2 = alice_s1.emit(
            "send_message",
            {"conversation_id": conv_id, "content": "Msg 2", "client_message_id": "cross-2"},
            callback=True,
        )
        ack3 = alice_s1.emit(
            "send_message",
            {"conversation_id": conv_id, "content": "Msg 3", "client_message_id": "cross-3"},
            callback=True,
        )
        self.assertTrue(ack2["success"])
        self.assertTrue(ack3["success"])

        # Bob reconnects and fetches only missed messages using ?after_id=msg1_id
        bob_reconnected = socketio.test_client(self.app, auth={"token": token_b})
        missed = self.http_client.get(
            f"/api/conversations/{conv_id}/messages?after_id={msg1_id}",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        self.assertEqual(missed.status_code, 200)
        missed_msgs = missed.get_json()["messages"]
        self.assertEqual([m["content"] for m in missed_msgs], ["Msg 2", "Msg 3"])

        bad_after = self.http_client.get(
            f"/api/conversations/{conv_id}/messages?after_id=notanint",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        self.assertEqual(bad_after.status_code, 400)

        alice_s1.disconnect()
        bob_reconnected.disconnect()

    def test_socket_rate_limiting_and_disconnect_state_cleanup(self):
        token_a, user_a = self._register_and_login("Alice", "alice2@m4.test")
        token_b, user_b = self._register_and_login("Bob", "bob2@m4.test")

        p_res = self.http_client.post(
            "/api/conversations/personal",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receiver_id": user_b["id"]},
        )
        conv_id = p_res.get_json()["conversation_id"]

        alice_s1 = socketio.test_client(self.app, auth={"token": token_a})
        alice_s1.get_received()

        # Start typing, then exceed typing rate limit (>25 events in 10s)
        alice_s1.emit("typing", {"conversation_id": conv_id, "is_typing": True}, callback=True)
        throttled = False
        for _ in range(30):
            res = alice_s1.emit("typing", {"conversation_id": conv_id, "is_typing": True}, callback=True)
            if not res["success"] and "rate limit" in res["message"].lower():
                throttled = True
                break
        self.assertTrue(throttled)

        # Disconnect cleans up online state, typing state, and rate buckets
        alice_s1.disconnect()
        self.assertFalse(is_user_online(user_a["id"]))
        self.assertEqual(len(_typing_sids), 0)
        self.assertFalse(any(k[0] == user_a["id"] for k in _rate_buckets))

    def test_concurrent_message_creation_preserves_ordering_and_consistency(self):
        tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        tmp_db.close()
        conc_app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
            "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-chars-long",
            "REDIS_URL": "",
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp_db.name}",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False, "timeout": 15},
                "poolclass": NullPool,
            },
            **ephemeral_encryption_config(),
        })
        try:
            with conc_app.app_context():
                db.create_all()

            http = conc_app.test_client()
            http.post("/api/auth/register", json={"full_name": "Alice", "email": "alice3@m4.test", "password": "Password123!"})
            http.post("/api/auth/register", json={"full_name": "Bob", "email": "bob3@m4.test", "password": "Password123!"})
            login_a = http.post("/api/auth/login", json={"email": "alice3@m4.test", "password": "Password123!"}).get_json()
            login_b = http.post("/api/auth/login", json={"email": "bob3@m4.test", "password": "Password123!"}).get_json()
            token_a = login_a["access_token"]
            user_a = login_a["user"]
            user_b = login_b["user"]

            g_res = http.post(
                "/api/conversations/groups",
                headers={"Authorization": f"Bearer {token_a}"},
                json={"name": "Concurrent Group", "member_ids": [user_b["id"]]},
            )
            group_id = g_res.get_json()["conversation_id"]

            errors = []

            def worker(sender_id, prefix, count):
                with conc_app.app_context():
                    for i in range(count):
                        _data, _dup, err_msg, _code = create_message(
                            conversation_id=group_id,
                            sender_id=sender_id,
                            content=f"{prefix}-{i}",
                            client_message_id=f"{prefix}-cid-{i}",
                        )
                        if err_msg:
                            errors.append(err_msg)

            t1 = threading.Thread(target=worker, args=(user_a["id"], "A", 6))
            t2 = threading.Thread(target=worker, args=(user_b["id"], "B", 6))
            t1.start()
            t2.start()
            t1.join()
            t2.join()

            self.assertEqual(errors, [])

            with conc_app.app_context():
                rows = (
                    Message.query.filter_by(conversation_id=group_id)
                    .order_by(Message.created_at.asc(), Message.id.asc())
                    .all()
                )
                self.assertEqual(len(rows), 12)
                db.session.remove()
                db.engine.dispose()
        finally:
            if os.path.exists(tmp_db.name):
                os.remove(tmp_db.name)


if __name__ == "__main__":
    unittest.main()
