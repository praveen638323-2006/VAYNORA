import unittest

from app import create_app
from extensions import db
from models import ConversationMember, User
from tests.test_helpers import ephemeral_encryption_config


def _auth_headers(token):
    return {"Authorization": f"Bearer {token}"}


def _register_and_login(client, full_name, email, password="TestPassword!123"):
    client.post(
        "/api/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    return client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )


def _test_config():
    return {
        "TESTING": True,
        "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
        "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
        "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-characters-long",
        "AUTH_RATE_LIMIT_ENABLED": False,
        **ephemeral_encryption_config(),
    }


class Batch2KnowledgeAndClearChatTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app(_test_config())
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()
        self.client = self.app.test_client()

        self.token_a = _register_and_login(
            self.client, "Alice K", "alice.b2@vaynora.test"
        ).get_json()["access_token"]
        self.token_b = _register_and_login(
            self.client, "Bob K", "bob.b2@vaynora.test"
        ).get_json()["access_token"]
        self.token_c = _register_and_login(
            self.client, "Charlie K", "charlie.b2@vaynora.test"
        ).get_json()["access_token"]

        self.user_a = User.query.filter_by(email="alice.b2@vaynora.test").first()
        self.user_b = User.query.filter_by(email="bob.b2@vaynora.test").first()

        self.dm_id = self.client.post(
            "/api/conversations/personal",
            json={"receiver_id": self.user_b.id},
            headers=_auth_headers(self.token_a),
        ).get_json()["conversation_id"]

        self.group_id = self.client.post(
            "/api/conversations/groups",
            json={"name": "Batch 2 Group", "member_ids": [self.user_b.id]},
            headers=_auth_headers(self.token_a),
        ).get_json()["conversation_id"]

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def _send(self, token, conv_id, content):
        res = self.client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": content},
            headers=_auth_headers(token),
        )
        self.assertEqual(res.status_code, 201)
        return res.get_json()["data"]

    def test_knowledge_space_crud_search_pagination_and_isolation(self):
        # Create collection
        col_res = self.client.post(
            "/api/knowledge/collections",
            json={"name": "Semester Notes", "description": "Python & Flask"},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(col_res.status_code, 201)
        col_id = col_res.get_json()["collection"]["id"]

        # Duplicate collection name rejected
        dup_col = self.client.post(
            "/api/knowledge/collections",
            json={"name": "Semester Notes"},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(dup_col.status_code, 409)

        # Save message into Knowledge Space
        msg = self._send(self.token_a, self.dm_id, "Important architecture decision")
        msg_item_res = self.client.post(
            "/api/knowledge/items",
            json={
                "item_type": "message",
                "message_id": msg["id"],
                "collection_id": col_id,
                "tags": ["architecture", "flask"],
            },
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(msg_item_res.status_code, 201)
        msg_item_id = msg_item_res.get_json()["item"]["id"]

        # Create personal note
        note_res = self.client.post(
            "/api/knowledge/items",
            json={
                "item_type": "note",
                "title": "Revision Plan",
                "content": "Review Alembic migrations and AES-GCM",
                "collection_id": col_id,
                "tags": ["flask", "exam"],
            },
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(note_res.status_code, 201)
        note_id = note_res.get_json()["item"]["id"]

        # Search and filter by tag
        search_res = self.client.get(
            "/api/knowledge/items?q=Alembic&tag=exam",
            headers=_auth_headers(self.token_a),
        ).get_json()
        self.assertEqual(search_res["total"], 1)
        self.assertEqual(search_res["items"][0]["id"], note_id)

        # Pagination
        page1 = self.client.get(
            "/api/knowledge/items?page=1&per_page=1",
            headers=_auth_headers(self.token_a),
        ).get_json()
        self.assertEqual(page1["total"], 2)
        self.assertTrue(page1["has_more"])
        self.assertEqual(len(page1["items"]), 1)

        # Isolation: Bob cannot view, update, delete, or convert Alice's items/collections
        self.assertEqual(
            self.client.get(f"/api/knowledge/items/{note_id}", headers=_auth_headers(self.token_b)).status_code,
            404,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/knowledge/items/{note_id}",
                json={"title": "Hacked"},
                headers=_auth_headers(self.token_b),
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/knowledge/items/{note_id}",
                headers=_auth_headers(self.token_b),
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/knowledge/collections/{col_id}",
                headers=_auth_headers(self.token_b),
            ).status_code,
            404,
        )

        # Overview counts accurate
        ov = self.client.get(
            "/api/knowledge/overview",
            headers=_auth_headers(self.token_a),
        ).get_json()["overview"]
        self.assertEqual(ov["total_items"], 2)
        self.assertEqual(ov["notes"], 1)
        self.assertEqual(ov["messages"], 1)
        self.assertEqual(ov["collections"], 1)

        # Convert knowledge item to Batch 1 Task + prevent duplicate conversion
        conv_res = self.client.post(
            f"/api/knowledge/items/{msg_item_id}/convert-task",
            json={"priority": "high"},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(conv_res.status_code, 201)
        task_id = conv_res.get_json()["task"]["id"]
        self.assertEqual(conv_res.get_json()["task"]["source_type"], "knowledge")

        dup_conv = self.client.post(
            f"/api/knowledge/items/{msg_item_id}/convert-task",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(dup_conv.status_code, 409)

        # Original item still exists and task exists in Batch 1 /api/tasks/
        self.assertEqual(
            self.client.get(f"/api/knowledge/items/{msg_item_id}", headers=_auth_headers(self.token_a)).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(f"/api/tasks/{task_id}", headers=_auth_headers(self.token_a)).status_code,
            200,
        )

    def test_clear_chat_is_user_specific_for_personal_and_group(self):
        dm_msg1 = self._send(self.token_a, self.dm_id, "DM message 1")
        dm_msg2 = self._send(self.token_b, self.dm_id, "DM message 2")
        grp_msg = self._send(self.token_b, self.group_id, "Group message 1")

        # Unauthorized user cannot clear
        self.assertEqual(
            self.client.post(
                f"/api/conversations/{self.dm_id}/clear",
                headers=_auth_headers(self.token_c),
            ).status_code,
            403,
        )

        # Alice clears personal DM
        clear_dm = self.client.post(
            f"/api/conversations/{self.dm_id}/clear",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(clear_dm.status_code, 200)
        self.assertEqual(clear_dm.get_json()["data"]["cleared_count"], 2)

        # Second clear is idempotent (0 newly cleared)
        clear_dm_again = self.client.post(
            f"/api/conversations/{self.dm_id}/clear",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(clear_dm_again.status_code, 200)
        self.assertEqual(clear_dm_again.get_json()["data"]["cleared_count"], 0)

        # Alice sees 0 messages; Bob STILL sees both DM messages
        alice_dm = self.client.get(
            f"/api/conversations/{self.dm_id}/messages",
            headers=_auth_headers(self.token_a),
        ).get_json()["messages"]
        self.assertEqual(len(alice_dm), 0)

        bob_dm = self.client.get(
            f"/api/conversations/{self.dm_id}/messages",
            headers=_auth_headers(self.token_b),
        ).get_json()["messages"]
        self.assertEqual({m["id"] for m in bob_dm}, {dm_msg1["id"], dm_msg2["id"]})

        # Alice clears group chat; group membership and Bob's view stay intact
        clear_grp = self.client.post(
            f"/api/conversations/{self.group_id}/clear",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(clear_grp.status_code, 200)

        alice_grp = self.client.get(
            f"/api/conversations/{self.group_id}/messages",
            headers=_auth_headers(self.token_a),
        ).get_json()["messages"]
        self.assertEqual(len(alice_grp), 0)

        bob_grp = self.client.get(
            f"/api/conversations/{self.group_id}/messages",
            headers=_auth_headers(self.token_b),
        ).get_json()["messages"]
        self.assertEqual([m["id"] for m in bob_grp], [grp_msg["id"]])

        # Membership still preserved for Alice
        member = ConversationMember.query.filter_by(
            conversation_id=self.group_id, user_id=self.user_a.id
        ).first()
        self.assertIsNotNone(member)

    def test_search_in_chat_decrypts_and_isolates(self):
        dm_msg = self._send(self.token_a, self.dm_id, "Quantum encryption check passed")
        self._send(self.token_b, self.group_id, "Quantum message in another chat")

        # Unauthorized user blocked
        self.assertEqual(
            self.client.get(
                f"/api/conversations/{self.dm_id}/messages/search?q=Quantum",
                headers=_auth_headers(self.token_c),
            ).status_code,
            403,
        )

        # Alice searches DM -> finds only DM message, never group message
        res = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/search?q=quantum",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["total"], 1)
        self.assertEqual(data["results"][0]["id"], dm_msg["id"])

        # After Alice hides it for herself, search no longer returns it to Alice
        self.client.delete(
            f"/api/conversations/{self.dm_id}/messages/{dm_msg['id']}/for-me",
            headers=_auth_headers(self.token_a),
        )
        after_alice = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/search?q=quantum",
            headers=_auth_headers(self.token_a),
        ).get_json()
        self.assertEqual(after_alice["total"], 0)

        # Bob still finds it in his search
        after_bob = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/search?q=quantum",
            headers=_auth_headers(self.token_b),
        ).get_json()
        self.assertEqual(after_bob["total"], 1)

    def test_conversation_mute_and_disappearing_messages_expiration(self):
        from datetime import datetime, timedelta, timezone
        from models import Message

        # Alice mutes DM -> Bob's mute state remains False
        mute_res = self.client.patch(
            f"/api/conversations/{self.dm_id}/settings",
            json={"is_muted": True},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(mute_res.status_code, 200)
        self.assertTrue(mute_res.get_json()["settings"]["is_muted"])

        bob_settings = self.client.get(
            f"/api/conversations/{self.dm_id}/settings",
            headers=_auth_headers(self.token_b),
        ).get_json()["settings"]
        self.assertFalse(bob_settings["is_muted"])

        # In group chat, non-admin Bob cannot change disappearing_seconds
        bob_grp_ttl = self.client.patch(
            f"/api/conversations/{self.group_id}/settings",
            json={"disappearing_seconds": 86400},
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(bob_grp_ttl.status_code, 403)

        # Existing message before enabling disappearing messages stays intact (no expires_at)
        old_msg = self._send(self.token_a, self.dm_id, "Legacy message stays")
        self.assertIsNone(old_msg.get("expires_at"))

        # Enable 24h disappearing messages on DM
        ttl_res = self.client.patch(
            f"/api/conversations/{self.dm_id}/settings",
            json={"disappearing_seconds": 86400},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(ttl_res.status_code, 200)
        self.assertEqual(ttl_res.get_json()["settings"]["disappearing_seconds"], 86400)

        # New message receives expires_at
        exp_msg = self._send(self.token_a, self.dm_id, "Temporary secret note")
        self.assertIsNotNone(exp_msg.get("expires_at"))

        # Simulate expiration -> message is hidden from history, search, and pinned
        row = db.session.get(Message, exp_msg["id"])
        row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
        row.is_pinned = True
        db.session.commit()

        msgs = self.client.get(
            f"/api/conversations/{self.dm_id}/messages",
            headers=_auth_headers(self.token_a),
        ).get_json()["messages"]
        self.assertEqual([m["id"] for m in msgs], [old_msg["id"]])

        search_res = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/search?q=Temporary",
            headers=_auth_headers(self.token_a),
        ).get_json()
        self.assertEqual(search_res["total"], 0)

        pinned_res = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/pinned",
            headers=_auth_headers(self.token_a),
        ).get_json()
        self.assertEqual(pinned_res["total"], 0)


if __name__ == "__main__":
    unittest.main()
