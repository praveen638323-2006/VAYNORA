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
from models import Conversation, ConversationMember, Message, User


class TestSmartArchiveVault(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-vault-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-vault-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(full_name="Alice Vault", email="alice@v.test", password_hash="x", is_active=True)
        self.bob = User(full_name="Bob Vault", email="bob@v.test", password_hash="x", is_active=True)
        db.session.add_all([self.alice, self.bob])
        db.session.flush()

        self.conv1 = Conversation(conversation_type="personal", created_by=self.alice.id)
        self.conv2 = Conversation(conversation_type="group", name="Project Delta", created_by=self.alice.id)
        db.session.add_all([self.conv1, self.conv2])
        db.session.flush()
        db.session.add_all([
            ConversationMember(conversation_id=self.conv1.id, user_id=self.alice.id),
            ConversationMember(conversation_id=self.conv1.id, user_id=self.bob.id),
            ConversationMember(conversation_id=self.conv2.id, user_id=self.alice.id),
        ])
        db.session.commit()

        self.alice_h = {"Authorization": f"Bearer {create_access_token(identity=str(self.alice.id))}"}
        self.bob_h = {"Authorization": f"Bearer {create_access_token(identity=str(self.bob.id))}"}

        # Configure Secure Vault PIN for Alice & Bob so protected /api/archive/* calls succeed
        ra = self.client.post(
            "/api/archive/security/setup",
            headers=self.alice_h,
            json={"pin": "2468", "confirm_pin": "2468", "pin_length": 4},
        )
        rb = self.client.post(
            "/api/archive/security/setup",
            headers=self.bob_h,
            json={"pin": "1357", "confirm_pin": "1357", "pin_length": 4},
        )
        self.alice_h["X-Vault-Token"] = ra.get_json()["vault_token"]
        self.bob_h["X-Vault-Token"] = rb.get_json()["vault_token"]

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def test_categories_crud_and_safe_deletion(self):
        # Auto-seeds 5 default categories
        r = self.client.get("/api/archive/categories", headers=self.alice_h)
        self.assertEqual(r.status_code, 200)
        cats = r.get_json()["categories"]
        names = [c["name"] for c in cats]
        self.assertEqual(set(names), {"Personal", "Business", "Important", "Completed", "Follow-up"})

        # Default category cannot be deleted
        default_id = cats[0]["id"]
        r = self.client.delete(f"/api/archive/categories/{default_id}", headers=self.alice_h)
        self.assertEqual(r.status_code, 400)

        # Create custom category + duplicate rejection
        r = self.client.post("/api/archive/categories", headers=self.alice_h, json={"name": "Clients", "color": "#10b981"})
        self.assertEqual(r.status_code, 201)
        custom_id = r.get_json()["category"]["id"]
        r_dup = self.client.post("/api/archive/categories", headers=self.alice_h, json={"name": "clients"})
        self.assertEqual(r_dup.status_code, 409)

        # Rename custom category
        r = self.client.patch(f"/api/archive/categories/{custom_id}", headers=self.alice_h, json={"name": "VIP Clients"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["category"]["name"], "VIP Clients")

        # Archive conv1 & assign custom category
        self.client.post(f"/api/conversations/{self.conv1.id}/archive", headers=self.alice_h)
        r = self.client.patch(
            f"/api/archive/conversations/{self.conv1.id}/category",
            headers=self.alice_h,
            json={"category_id": custom_id},
        )
        self.assertEqual(r.status_code, 200)

        # Delete custom category safely -> conversation stays archived & becomes uncategorized
        r = self.client.delete(f"/api/archive/categories/{custom_id}", headers=self.alice_h)
        self.assertEqual(r.status_code, 200)
        vault = self.client.get("/api/archive/?category_id=uncategorized", headers=self.alice_h).get_json()
        self.assertEqual(vault["total"], 1)

    def test_analytics_search_filters_history_and_bulk(self):
        # Add message so unread count exists for Alice on conv1
        self.client.post(
            f"/api/conversations/{self.conv1.id}/messages",
            headers=self.bob_h,
            json={"content": "Quarterly invoice attached"},
        )
        msg_count_before = Message.query.count()

        # Archive both conversations for Alice
        self.client.post(f"/api/conversations/{self.conv1.id}/archive", headers=self.alice_h)
        self.client.post(f"/api/conversations/{self.conv2.id}/archive", headers=self.alice_h)

        # Bob's vault stays empty (per-user isolation)
        bob_vault = self.client.get("/api/archive/", headers=self.bob_h).get_json()
        self.assertEqual(bob_vault["total"], 0)

        # Bulk assign Important category
        cats = self.client.get("/api/archive/categories", headers=self.alice_h).get_json()["categories"]
        important_id = next(c["id"] for c in cats if c["name"] == "Important")

        # Unauthorized bulk rejected
        r = self.client.post(
            "/api/archive/bulk",
            headers=self.bob_h,
            json={"action": "restore", "conversation_ids": [self.conv2.id]},
        )
        self.assertEqual(r.status_code, 403)

        r = self.client.post(
            "/api/archive/bulk",
            headers=self.alice_h,
            json={"action": "assign_category", "conversation_ids": [self.conv1.id, self.conv2.id], "category_id": important_id},
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["updated_count"], 2)

        # Analytics reflect real DB state
        stats = self.client.get("/api/archive/analytics", headers=self.alice_h).get_json()["analytics"]
        self.assertEqual(stats["total_archived"], 2)
        self.assertEqual(stats["personal"], 1)
        self.assertEqual(stats["important"], 2)
        self.assertEqual(stats["unread_archived"], 1)
        self.assertEqual(stats["recently_archived"], 2)

        # Search by message content
        r = self.client.get("/api/archive/?q=invoice&unread_only=1", headers=self.alice_h)
        self.assertEqual(r.get_json()["total"], 1)

        # Bulk restore preserves messages and records history
        r = self.client.post(
            "/api/archive/bulk",
            headers=self.alice_h,
            json={"action": "restore", "conversation_ids": [self.conv1.id, self.conv2.id]},
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(Message.query.count(), msg_count_before)
        self.assertEqual(self.client.get("/api/archive/", headers=self.alice_h).get_json()["total"], 0)

        # Real event history recorded
        hist = self.client.get("/api/archive/history", headers=self.alice_h).get_json()["events"]
        actions = [e["action"] for e in hist]
        self.assertIn("archived", actions)
        self.assertIn("bulk_category_changed", actions)
        self.assertIn("bulk_restored", actions)


if __name__ == "__main__":
    unittest.main()
