from datetime import datetime, timedelta, timezone
import os
import tempfile
import unittest
from unittest.mock import patch

from app import create_app
from extensions import db, socketio
from models import BlockedUser, Conversation, Moment, MomentPrivacy, User
from tests.test_helpers import ephemeral_encryption_config


class MomentsBatchBTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        os.environ["REDIS_URL"] = "disabled"
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-moments-batch-b-secret-key-32-chars!!",
            "SECRET_KEY": "test-moments-batch-b-flask-secret",
            "REDIS_URL": "",
            "MOMENT_UPLOAD_DIR": self.tmpdir.name,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(full_name="Alice", email="alice@b.test", is_active=True)
        self.alice.set_password("StrongPass123!")
        self.bob = User(full_name="Bob", email="bob@b.test", is_active=True)
        self.bob.set_password("StrongPass123!")
        self.charlie = User(full_name="Charlie", email="charlie@b.test", is_active=True)
        self.charlie.set_password("StrongPass123!")
        db.session.add_all([self.alice, self.bob, self.charlie])
        db.session.commit()

        self.alice_h = self._auth("alice@b.test")
        self.bob_h = self._auth("bob@b.test")
        self.charlie_h = self._auth("charlie@b.test")

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()
        self.tmpdir.cleanup()

    def _auth(self, email):
        resp = self.client.post("/api/auth/login", json={"email": email, "password": "StrongPass123!"})
        self.assertEqual(resp.status_code, 200)
        return {"Authorization": f"Bearer {resp.get_json()['access_token']}"}

    def _create_text(self, headers, text, privacy_mode="contacts"):
        r = self.client.post(
            "/api/moments",
            json={"text_content": text, "privacy_mode": privacy_mode},
            headers=headers,
        )
        self.assertEqual(r.status_code, 201, r.get_data(as_text=True))
        return r.get_json()["moment"]["id"]

    def test_feed_grouping_unviewed_order_and_exclusions(self):
        m_a1 = self._create_text(self.alice_h, "Alice first")
        self._create_text(self.alice_h, "Alice second")
        self._create_text(self.charlie_h, "Charlie story")

        # Expired & deleted moments must be excluded
        expired = Moment(
            user_id=self.alice.id,
            moment_type="text",
            text_content="Expired",
            created_at=datetime.now(timezone.utc) - timedelta(hours=26),
            expires_at=datetime.now(timezone.utc) - timedelta(hours=2),
        )
        deleted = Moment(
            user_id=self.alice.id,
            moment_type="text",
            text_content="Deleted",
            is_deleted=True,
        )
        db.session.add_all([expired, deleted])
        db.session.commit()

        feed = self.client.get("/api/moments/feed", headers=self.bob_h).get_json()["groups"]
        # Bob should see Alice and Charlie (not Bob himself)
        self.assertEqual(len(feed), 2)
        alice_grp = next(g for g in feed if g["user"]["id"] == self.alice.id)
        self.assertEqual(len(alice_grp["moments"]), 2)
        self.assertEqual(alice_grp["moments"][0]["id"], m_a1)
        self.assertTrue(alice_grp["has_unviewed"])

        # Mark Charlie viewed -> Alice (unviewed) should sort ahead of Charlie (seen)
        charlie_mid = next(g for g in feed if g["user"]["id"] == self.charlie.id)["moments"][0]["id"]
        self.client.post(f"/api/moments/{charlie_mid}/view", headers=self.bob_h)

        feed2 = self.client.get("/api/moments/feed", headers=self.bob_h).get_json()["groups"]
        self.assertEqual(feed2[0]["user"]["id"], self.alice.id)
        self.assertEqual(feed2[1]["user"]["id"], self.charlie.id)
        self.assertFalse(feed2[1]["has_unviewed"])

    def test_view_tracking_dedup_self_view_and_owner_only_viewers(self):
        mid = self._create_text(self.alice_h, "Track my views")

        # Self view does not record a viewer entry
        sv = self.client.post(f"/api/moments/{mid}/view", headers=self.alice_h)
        self.assertEqual(sv.status_code, 200)
        self.assertTrue(sv.get_json()["self_view"])
        self.assertEqual(sv.get_json()["view_count"], 0)

        # Bob views twice -> deduplicated to 1
        v1 = self.client.post(f"/api/moments/{mid}/view", headers=self.bob_h).get_json()
        v2 = self.client.post(f"/api/moments/{mid}/view", headers=self.bob_h).get_json()
        self.assertTrue(v1["recorded"])
        self.assertFalse(v2["recorded"])
        self.assertEqual(v2["view_count"], 1)

        # Non-owner forbidden from viewer list
        self.assertEqual(self.client.get(f"/api/moments/{mid}/viewers", headers=self.bob_h).status_code, 403)

        # Owner sees Bob
        viewers = self.client.get(f"/api/moments/{mid}/viewers", headers=self.alice_h).get_json()
        self.assertEqual(viewers["view_count"], 1)
        self.assertEqual(viewers["viewers"][0]["user_id"], self.bob.id)

    def test_emoji_reactions_upsert_toggle_and_owner_block(self):
        mid = self._create_text(self.alice_h, "React to this")
        self.client.post(f"/api/moments/{mid}/view", headers=self.bob_h)

        # Owner cannot react to own moment
        self.assertEqual(self.client.post(f"/api/moments/{mid}/react", json={"emoji": "🔥"}, headers=self.alice_h).status_code, 400)

        # Add, update, and toggle off
        r1 = self.client.post(f"/api/moments/{mid}/react", json={"emoji": "❤️"}, headers=self.bob_h).get_json()
        self.assertEqual(r1["my_reaction"], "❤️")
        self.assertEqual(r1["reaction_count"], 1)

        r2 = self.client.post(f"/api/moments/{mid}/react", json={"emoji": "🔥"}, headers=self.bob_h).get_json()
        self.assertEqual(r2["my_reaction"], "🔥")
        self.assertEqual(r2["reaction_count"], 1)

        viewers = self.client.get(f"/api/moments/{mid}/viewers", headers=self.alice_h).get_json()
        self.assertEqual(viewers["viewers"][0]["reaction_emoji"], "🔥")
        self.assertEqual(viewers["reaction_summary"], {"🔥": 1})

        r3 = self.client.post(f"/api/moments/{mid}/react", json={"emoji": "🔥", "toggle": True}, headers=self.bob_h).get_json()
        self.assertIsNone(r3["my_reaction"])
        self.assertEqual(r3["reaction_count"], 0)

    def test_private_reply_uses_personal_chat_and_respects_blocks(self):
        mid = self._create_text(self.alice_h, "Coffee later?")
        reply = self.client.post(
            f"/api/moments/{mid}/reply",
            json={"message": "Count me in!"},
            headers=self.bob_h,
        )
        self.assertEqual(reply.status_code, 201, reply.get_data(as_text=True))
        data = reply.get_json()
        conv = db.session.get(Conversation, data["conversation_id"])
        self.assertEqual(conv.conversation_type, "personal")
        self.assertIn("Coffee later?", data["message"]["content"])
        self.assertIn("Count me in!", data["message"]["content"])

        # Reply again reuses the same personal conversation
        reply2 = self.client.post(
            f"/api/moments/{mid}/reply",
            json={"message": "At 5pm?"},
            headers=self.bob_h,
        )
        self.assertEqual(reply2.get_json()["conversation_id"], conv.id)

        # Blocked user cannot view, react, or reply
        db.session.add(BlockedUser(blocker_id=self.alice.id, blocked_id=self.charlie.id))
        db.session.commit()
        self.assertEqual(self.client.get(f"/api/moments/{mid}", headers=self.charlie_h).status_code, 403)
        self.assertEqual(self.client.post(f"/api/moments/{mid}/react", json={"emoji": "❤️"}, headers=self.charlie_h).status_code, 403)
        self.assertEqual(self.client.post(f"/api/moments/{mid}/reply", json={"message": "Hi"}, headers=self.charlie_h).status_code, 403)

    def test_socketio_authorization_scoping(self):
        db.session.add(BlockedUser(blocker_id=self.alice.id, blocked_id=self.charlie.id))
        db.session.commit()

        with patch.object(socketio, "emit") as mock_emit:
            mid = self._create_text(self.alice_h, "Private broadcast")
            created_calls = [c for c in mock_emit.call_args_list if c.args[0] == "moment:created"]
            rooms = {c.kwargs.get("to") for c in created_calls}
            self.assertIn(f"user:{self.bob.id}", rooms)
            self.assertNotIn(f"user:{self.charlie.id}", rooms)

            mock_emit.reset_mock()
            self.client.post(f"/api/moments/{mid}/view", headers=self.bob_h)
            viewed_rooms = {c.kwargs.get("to") for c in mock_emit.call_args_list if c.args[0] == "moment:viewed"}
            self.assertEqual(viewed_rooms, {f"user:{self.alice.id}"})

            mock_emit.reset_mock()
            self.client.post(f"/api/moments/{mid}/react", json={"emoji": "👏"}, headers=self.bob_h)
            reacted_rooms = {c.kwargs.get("to") for c in mock_emit.call_args_list if c.args[0] == "moment:reacted"}
            self.assertEqual(reacted_rooms, {f"user:{self.alice.id}"})

    def test_privacy_only_allowlist_enforced(self):
        mid = self._create_text(self.alice_h, "VIP only", privacy_mode="only")
        db.session.add(MomentPrivacy(moment_id=mid, target_user_id=self.bob.id, rule="include"))
        db.session.commit()

        bob_feed = self.client.get("/api/moments/feed", headers=self.bob_h).get_json()["groups"]
        charlie_feed = self.client.get("/api/moments/feed", headers=self.charlie_h).get_json()["groups"]
        self.assertEqual(len(bob_feed), 1)
        self.assertEqual(len(charlie_feed), 0)
        self.assertEqual(self.client.get(f"/api/moments/{mid}", headers=self.charlie_h).status_code, 403)


if __name__ == "__main__":
    unittest.main()
