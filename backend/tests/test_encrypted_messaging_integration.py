import base64
from datetime import datetime, timezone
import json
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


class EncryptedMessagingIntegrationTestCase(unittest.TestCase):
    def setUp(self):
        clear_all_presence()
        self.key_cfg = ephemeral_encryption_config(versions=("v1", "v2"), active_version="v1")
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
            **self.key_cfg,
        })
        self.client = self.app.test_client()

        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        clear_all_presence()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(self, full_name, email, password="Password123!"):
        r = self.client.post("/api/auth/register", json={
            "full_name": full_name,
            "email": email,
            "password": password,
        })
        self.assertEqual(r.status_code, 201, r.get_json())
        l = self.client.post("/api/auth/login", json={
            "email": email,
            "password": password,
        })
        self.assertEqual(l.status_code, 200, l.get_json())
        data = l.get_json()
        return data["access_token"], data["user"]

    def _auth(self, token):
        return {"Authorization": f"Bearer {token}"}

    def test_encrypted_writes_backward_compatible_reads_edits_and_idempotency(self):
        tok_a, user_a = self._register_and_login("Alice", "alice@m4step1.test")
        tok_b, user_b = self._register_and_login("Bob", "bob@m4step1.test")
        tok_c, _user_c = self._register_and_login("Eve", "eve@m4step1.test")

        p_res = self.client.post(
            "/api/conversations/personal",
            headers=self._auth(tok_a),
            json={"receiver_id": user_b["id"]},
        )
        self.assertEqual(p_res.status_code, 201)
        conv_id = p_res.get_json()["conversation_id"]

        # Seed a legacy plaintext message (before backfill) in the same conversation
        with self.app.app_context():
            legacy_msg = Message(
                conversation_id=conv_id,
                sender_id=user_a["id"],
                content="Legacy plaintext hello",
                encryption_status="plaintext",
                client_message_id="legacy-1",
                created_at=datetime(2026, 12, 1, 10, 0, 0, tzinfo=timezone.utc),
            )
            db.session.add(legacy_msg)
            db.session.commit()
            legacy_id = legacy_msg.id

        # Bob connects across 2 sessions
        sio_a = socketio.test_client(self.app, auth={"token": tok_a})
        sio_b1 = socketio.test_client(self.app, auth={"token": tok_b})
        sio_b2 = socketio.test_client(self.app, auth={"token": tok_b})
        sio_c = socketio.test_client(self.app, auth={"token": tok_c})
        sio_b1.get_received()
        sio_b2.get_received()

        # 1. New REST message (Tamil + emoji) must store ciphertext with content=NULL in DB
        rest_text = "வணக்கம் Bob! Secret plan 🔐"
        rest_send = self.client.post(
            f"/api/conversations/{conv_id}/messages",
            headers=self._auth(tok_a),
            json={"content": rest_text, "client_message_id": "m4-rest-1"},
        )
        self.assertEqual(rest_send.status_code, 201)
        rest_msg = rest_send.get_json()["data"]
        self.assertEqual(rest_msg["content"], rest_text)
        self.assertNotIn("content_ciphertext", rest_msg)
        self.assertNotIn("content_nonce", rest_msg)

        with self.app.app_context():
            db_msg = db.session.get(Message, rest_msg["id"])
            self.assertIsNone(db_msg.content)
            self.assertEqual(db_msg.encryption_status, "encrypted")
            self.assertEqual(db_msg.encryption_key_version, "v1")
            self.assertIsNotNone(db_msg.content_ciphertext)
            self.assertIsNotNone(db_msg.content_nonce)
            orig_ct, orig_nonce = db_msg.content_ciphertext, db_msg.content_nonce

        # Idempotent retry returns same decrypted content without rotating nonce or duplicating
        rest_retry = self.client.post(
            f"/api/conversations/{conv_id}/messages",
            headers=self._auth(tok_a),
            json={"content": rest_text, "client_message_id": "m4-rest-1"},
        )
        self.assertEqual(rest_retry.status_code, 200)
        self.assertTrue(rest_retry.get_json()["duplicate"])
        self.assertEqual(rest_retry.get_json()["data"]["content"], rest_text)
        with self.app.app_context():
            db_msg = db.session.get(Message, rest_msg["id"])
            self.assertEqual(db_msg.content_ciphertext, orig_ct)
            self.assertEqual(db_msg.content_nonce, orig_nonce)

        # Both Bob sessions received decrypted Socket.IO broadcast
        for sock in (sio_b1, sio_b2):
            evts = [e for e in sock.get_received() if e["name"] == "new_message"]
            self.assertEqual(len(evts), 1)
            self.assertEqual(evts[0]["args"][0]["content"], rest_text)

        # 2. New Socket.IO message stores encrypted row in DB & supports edit with new nonce
        sio_ack = sio_a.emit(
            "send_message",
            {
                "conversation_id": conv_id,
                "content": "Socket encrypted line",
                "client_message_id": "m4-sio-1",
            },
            callback=True,
        )
        self.assertTrue(sio_ack["success"])
        sio_msg_id = sio_ack["data"]["id"]
        self.assertEqual(sio_ack["data"]["content"], "Socket encrypted line")

        with self.app.app_context():
            sio_row = db.session.get(Message, sio_msg_id)
            self.assertIsNone(sio_row.content)
            self.assertEqual(sio_row.encryption_status, "encrypted")
            old_nonce = sio_row.content_nonce

        # Edit legacy plaintext message -> upgrades to encrypted & sets content=NULL
        edit_legacy = self.client.put(
            f"/api/conversations/{conv_id}/messages/{legacy_id}",
            headers=self._auth(tok_a),
            json={"content": "Legacy upgraded to encrypted"},
        )
        self.assertEqual(edit_legacy.status_code, 200)
        self.assertEqual(edit_legacy.get_json()["data"]["content"], "Legacy upgraded to encrypted")
        with self.app.app_context():
            leg_row = db.session.get(Message, legacy_id)
            self.assertIsNone(leg_row.content)
            self.assertEqual(leg_row.encryption_status, "encrypted")

        # Edit encrypted Socket.IO message -> generates a brand-new nonce
        sio_edit = sio_a.emit(
            "edit_message",
            {
                "conversation_id": conv_id,
                "message_id": sio_msg_id,
                "content": "Socket encrypted edited",
            },
            callback=True,
        )
        self.assertTrue(sio_edit["success"])
        self.assertEqual(sio_edit["data"]["content"], "Socket encrypted edited")
        with self.app.app_context():
            sio_row_after = db.session.get(Message, sio_msg_id)
            self.assertNotEqual(sio_row_after.content_nonce, old_nonce)
            self.assertIsNone(sio_row_after.content)

        # 3. Conversation list & history & unauthorized access
        unauth_hist = self.client.get(
            f"/api/conversations/{conv_id}/messages",
            headers=self._auth(tok_c),
        )
        self.assertEqual(unauth_hist.status_code, 403)
        unauth_sio = sio_c.emit("join_conversation", {"conversation_id": conv_id}, callback=True)
        self.assertFalse(unauth_sio["success"])

        bob_convs = self.client.get("/api/conversations/", headers=self._auth(tok_b)).get_json()
        self.assertEqual(
            bob_convs["conversations"][0]["last_message"]["content"],
            "Socket encrypted edited",
        )

        # Read receipts work with encrypted messages
        read_ack = sio_b1.emit(
            "mark_read",
            {"conversation_id": conv_id, "up_to_message_id": sio_msg_id},
            callback=True,
        )
        self.assertTrue(read_ack["success"])

        sio_a.disconnect()
        sio_b1.disconnect()
        sio_b2.disconnect()
        sio_c.disconnect()

    def test_pagination_after_id_key_rotation_groups_workspaces_and_fail_closed(self):
        tok_a, user_a = self._register_and_login("Alice", "alice2@m4step1.test")
        tok_b, user_b = self._register_and_login("Bob", "bob2@m4step1.test")
        tok_out, _out = self._register_and_login("Outsider", "out@m4step1.test")

        # Group conversation encryption & pagination
        grp_res = self.client.post(
            "/api/conversations/groups",
            headers=self._auth(tok_a),
            json={"name": "Encrypted Squad", "member_ids": [user_b["id"]]},
        )
        self.assertEqual(grp_res.status_code, 201)
        grp_id = grp_res.get_json()["conversation_id"]

        created_ids = []
        for idx in range(1, 5):
            r = self.client.post(
                f"/api/conversations/{grp_id}/messages",
                headers=self._auth(tok_a),
                json={"content": f"Page item {idx}", "client_message_id": f"pg-{idx}"},
            )
            self.assertEqual(r.status_code, 201)
            created_ids.append(r.get_json()["data"]["id"])

        # Key rotation v1 -> v2; 5th message encrypted under v2
        self.app.config["MESSAGE_ACTIVE_KEY_VERSION"] = "v2"
        r5 = self.client.post(
            f"/api/conversations/{grp_id}/messages",
            headers=self._auth(tok_b),
            json={"content": "Rotated v2 item", "client_message_id": "pg-5"},
        )
        self.assertEqual(r5.status_code, 201)
        created_ids.append(r5.get_json()["data"]["id"])

        # Verify DB has both v1 and v2 records with content=NULL
        with self.app.app_context():
            v1_row = db.session.get(Message, created_ids[0])
            v2_row = db.session.get(Message, created_ids[4])
            self.assertEqual(v1_row.encryption_key_version, "v1")
            self.assertEqual(v2_row.encryption_key_version, "v2")
            self.assertIsNone(v1_row.content)
            self.assertIsNone(v2_row.content)

        # Pagination: latest 2 records, then before_id, then after_id reconnect sync
        page1 = self.client.get(
            f"/api/conversations/{grp_id}/messages?limit=2",
            headers=self._auth(tok_b),
        ).get_json()
        self.assertTrue(page1["has_more"])
        self.assertEqual([m["content"] for m in page1["messages"]], ["Page item 4", "Rotated v2 item"])

        page2 = self.client.get(
            f"/api/conversations/{grp_id}/messages?limit=2&before_id={page1['messages'][0]['id']}",
            headers=self._auth(tok_b),
        ).get_json()
        self.assertTrue(page2["has_more"])
        self.assertEqual([m["content"] for m in page2["messages"]], ["Page item 2", "Page item 3"])

        after_sync = self.client.get(
            f"/api/conversations/{grp_id}/messages?after_id={created_ids[2]}",
            headers=self._auth(tok_b),
        ).get_json()
        self.assertEqual([m["content"] for m in after_sync["messages"]], ["Page item 4", "Rotated v2 item"])

        # Business workspace channel encryption + isolation
        ws_res = self.client.post(
            "/api/workspaces/",
            headers=self._auth(tok_a),
            json={"name": "Secure Corp"},
        )
        self.assertEqual(ws_res.status_code, 201)
        ws_id = ws_res.get_json()["workspace"]["id"]
        ws_channels = self.client.get(
            f"/api/workspaces/{ws_id}/conversations",
            headers=self._auth(tok_a),
        ).get_json()["conversations"]
        ws_ch_id = ws_channels[0]["conversation_id"]

        ws_send = self.client.post(
            f"/api/conversations/{ws_ch_id}/messages",
            headers=self._auth(tok_a),
            json={"content": "Workspace confidential memo", "client_message_id": "ws-enc-1"},
        )
        self.assertEqual(ws_send.status_code, 201)

        ws_preview = self.client.get(
            f"/api/workspaces/{ws_id}/conversations",
            headers=self._auth(tok_a),
        ).get_json()["conversations"]
        self.assertEqual(ws_preview[0]["last_message"]["content"], "Workspace confidential memo")
        self.assertEqual(
            self.client.get(
                f"/api/conversations/{ws_ch_id}/messages",
                headers=self._auth(tok_out),
            ).status_code,
            403,
        )

        # Tampered ciphertext MUST fail closed (never fall back to plaintext even if content was present)
        with self.app.app_context():
            tampered = db.session.get(Message, created_ids[0])
            tampered.content = "SHOULD_NEVER_FALLBACK"
            raw = bytearray(base64.b64decode(tampered.content_ciphertext))
            raw[0] ^= 0xFF
            tampered.content_ciphertext = base64.b64encode(bytes(raw)).decode("ascii")
            db.session.commit()

        fail_hist = self.client.get(
            f"/api/conversations/{grp_id}/messages",
            headers=self._auth(tok_a),
        )
        self.assertEqual(fail_hist.status_code, 500)
        self.assertFalse(fail_hist.get_json()["success"])
        self.assertNotIn("SHOULD_NEVER_FALLBACK", json.dumps(fail_hist.get_json()))

        # Delete tampered encrypted message works cleanly, restoring healthy group reads
        del_res = self.client.delete(
            f"/api/conversations/{grp_id}/messages/{created_ids[0]}",
            headers=self._auth(tok_a),
        )
        self.assertEqual(del_res.status_code, 200)
        ok_hist = self.client.get(
            f"/api/conversations/{grp_id}/messages",
            headers=self._auth(tok_a),
        )
        self.assertEqual(ok_hist.status_code, 200)
        self.assertEqual(ok_hist.get_json()["total_messages"], 4)

        # Missing keys on write fails closed without storing plaintext
        self.app.config["MESSAGE_ENCRYPTION_KEYS"] = ""
        self.app.config["MESSAGE_ACTIVE_KEY_VERSION"] = ""
        fail_write = self.client.post(
            f"/api/conversations/{grp_id}/messages",
            headers=self._auth(tok_a),
            json={"content": "Must not save plaintext", "client_message_id": "no-key-1"},
        )
        self.assertEqual(fail_write.status_code, 500)
        with self.app.app_context():
            self.assertIsNone(Message.query.filter_by(client_message_id="no-key-1").first())


if __name__ == "__main__":
    unittest.main()
