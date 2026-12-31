import io
import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["MESSAGE_ENCRYPTION_KEYS"] = '{"v1":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}'
os.environ["MESSAGE_ACTIVE_KEY_VERSION"] = "v1"
os.environ["REDIS_URL"] = "disabled"

from flask_jwt_extended import create_access_token

from app import create_app
from extensions import db
from models import Conversation, ConversationMember, User


class TestPhase2BlockArchive(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-phase2-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-phase2-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(full_name="Alice One", email="alice@p2.test", password_hash="x", is_active=True)
        self.bob = User(full_name="Bob Two", email="bob@p2.test", password_hash="x", is_active=True)
        self.charlie = User(full_name="Charlie Three", email="charlie@p2.test", password_hash="x", is_active=True)
        db.session.add_all([self.alice, self.bob, self.charlie])
        db.session.flush()

        self.conv = Conversation(conversation_type="personal", created_by=self.alice.id)
        db.session.add(self.conv)
        db.session.flush()
        db.session.add_all([
            ConversationMember(conversation_id=self.conv.id, user_id=self.alice.id),
            ConversationMember(conversation_id=self.conv.id, user_id=self.bob.id),
        ])
        db.session.commit()

        self.tokens = {
            "alice": create_access_token(identity=str(self.alice.id)),
            "bob": create_access_token(identity=str(self.bob.id)),
            "charlie": create_access_token(identity=str(self.charlie.id)),
        }

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def _headers(self, name):
        return {"Authorization": f"Bearer {self.tokens[name]}"}

    def test_block_lifecycle_permissions_and_message_restrictions(self):
        # Cannot block self
        r = self.client.post("/api/blocks/", headers=self._headers("alice"), json={"user_id": self.alice.id})
        self.assertEqual(r.status_code, 400)

        # Send message before blocking works
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self._headers("alice"),
            json={"content": "Hello before block"},
        )
        self.assertEqual(r.status_code, 201)

        # Alice blocks Bob (idempotent on repeat)
        r = self.client.post("/api/blocks/", headers=self._headers("alice"), json={"user_id": self.bob.id})
        self.assertEqual(r.status_code, 201)
        r2 = self.client.post("/api/blocks/", headers=self._headers("alice"), json={"user_id": self.bob.id})
        self.assertEqual(r2.status_code, 200)

        # Blocked list & search
        r = self.client.get("/api/blocks/?q=Bob", headers=self._headers("alice"))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["total"], 1)

        # Directional status
        alice_status = self.client.get(f"/api/blocks/status/{self.bob.id}", headers=self._headers("alice")).get_json()
        self.assertTrue(alice_status["blocked_by_me"])
        self.assertFalse(alice_status["blocked_me"])
        bob_status = self.client.get(f"/api/blocks/status/{self.alice.id}", headers=self._headers("bob")).get_json()
        self.assertFalse(bob_status["blocked_by_me"])
        self.assertTrue(bob_status["blocked_me"])

        # Neither Alice nor Bob can send messages while blocked
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self._headers("bob"),
            json={"content": "Should be blocked"},
        )
        self.assertEqual(r.status_code, 403)
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self._headers("alice"),
            json={"content": "Should also be blocked"},
        )
        self.assertEqual(r.status_code, 403)

        # Bob cannot upload attachment while blocked
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/attachments",
            headers=self._headers("bob"),
            data={"file": (io.BytesIO(b"hello"), "note.txt"), "message_type": "file"},
            content_type="multipart/form-data",
        )
        self.assertEqual(r.status_code, 403)

        # Existing history remains accessible
        r = self.client.get(f"/api/conversations/{self.conv.id}/messages", headers=self._headers("alice"))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.get_json()["messages"]), 1)

        # Bob cannot unblock Alice's block
        r = self.client.delete(f"/api/blocks/{self.alice.id}", headers=self._headers("bob"))
        self.assertEqual(r.status_code, 404)

        # Alice unblocks Bob -> messaging works again
        r = self.client.delete(f"/api/blocks/{self.bob.id}", headers=self._headers("alice"))
        self.assertEqual(r.status_code, 200)
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self._headers("bob"),
            json={"content": "Hello after unblock"},
        )
        self.assertEqual(r.status_code, 201)

    def test_block_prevents_new_personal_chat_and_call(self):
        # Alice blocks Charlie before any conversation exists
        self.client.post("/api/blocks/", headers=self._headers("alice"), json={"user_id": self.charlie.id})
        r = self.client.post(
            "/api/conversations/personal",
            headers=self._headers("charlie"),
            json={"receiver_id": self.alice.id},
        )
        self.assertEqual(r.status_code, 403)

        # Verify block service blocks call between Alice and Bob
        self.client.post("/api/blocks/", headers=self._headers("alice"), json={"user_id": self.bob.id})
        from services.block_service import is_blocked_between
        self.assertTrue(is_blocked_between(self.alice.id, self.bob.id))

    def test_archive_unarchive_isolation_and_persistence(self):
        # Non-member cannot archive
        r = self.client.patch(
            f"/api/conversations/{self.conv.id}/archive",
            headers=self._headers("charlie"),
            json={"is_archived": True},
        )
        self.assertEqual(r.status_code, 403)

        # Add a message so unread count exists for Bob
        self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self._headers("alice"),
            json={"content": "Unread before archive"},
        )

        # Bob archives conversation
        r = self.client.patch(
            f"/api/conversations/{self.conv.id}/archive",
            headers=self._headers("bob"),
            json={"is_archived": True},
        )
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.get_json()["is_archived"])

        # Normal inbox excludes archived for Bob
        r = self.client.get("/api/conversations/?archived=false", headers=self._headers("bob"))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["total_conversations"], 0)

        # Archived filter returns it with unread count intact
        r = self.client.get("/api/conversations/?archived=true", headers=self._headers("bob"))
        self.assertEqual(r.status_code, 200)
        convs = r.get_json()["conversations"]
        self.assertEqual(len(convs), 1)
        self.assertTrue(convs[0]["is_archived"])
        self.assertEqual(convs[0]["unread_count"], 1)

        # Alice's inbox is NOT affected
        r = self.client.get("/api/conversations/?archived=false", headers=self._headers("alice"))
        self.assertEqual(r.get_json()["total_conversations"], 1)

        # Unarchive restores conversation to Bob's inbox
        r = self.client.post(f"/api/conversations/{self.conv.id}/unarchive", headers=self._headers("bob"))
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.get_json()["is_archived"])

        r = self.client.get("/api/conversations/?archived=false", headers=self._headers("bob"))
        self.assertEqual(r.get_json()["total_conversations"], 1)


if __name__ == "__main__":
    unittest.main()
