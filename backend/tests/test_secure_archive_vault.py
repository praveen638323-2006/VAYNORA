import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["MESSAGE_ENCRYPTION_KEYS"] = '{"v1":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}'
os.environ["MESSAGE_ACTIVE_KEY_VERSION"] = "v1"
os.environ["REDIS_URL"] = "disabled"

from flask_jwt_extended import create_access_token
from werkzeug.security import generate_password_hash

from app import create_app
from extensions import db
from models import ArchiveVaultSecurity, Conversation, ConversationMember, User


class TestSecureArchiveVault(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-secvault-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-secvault-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(
            full_name="Alice Secure",
            email="alice@sv.test",
            password_hash=generate_password_hash("AlicePass!234"),
            is_active=True,
        )
        self.bob = User(
            full_name="Bob Secure",
            email="bob@sv.test",
            password_hash=generate_password_hash("BobPass!234"),
            is_active=True,
        )
        db.session.add_all([self.alice, self.bob])
        db.session.flush()

        self.conv = Conversation(conversation_type="personal", created_by=self.alice.id)
        db.session.add(self.conv)
        db.session.flush()
        db.session.add_all([
            ConversationMember(conversation_id=self.conv.id, user_id=self.alice.id),
            ConversationMember(conversation_id=self.conv.id, user_id=self.bob.id),
        ])
        db.session.commit()

        self.alice_h = {"Authorization": f"Bearer {create_access_token(identity=str(self.alice.id))}"}
        self.bob_h = {"Authorization": f"Bearer {create_access_token(identity=str(self.bob.id))}"}

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def test_pin_setup_unlock_guard_cross_user_and_hash_safety(self):
        # Locked with setup_required before setup
        r = self.client.get("/api/archive/", headers=self.alice_h)
        self.assertEqual(r.status_code, 423)
        self.assertTrue(r.get_json()["setup_required"])

        # Reject non-numeric & mismatched PIN
        r = self.client.post(
            "/api/archive/security/setup",
            headers=self.alice_h,
            json={"pin": "12ab", "confirm_pin": "12ab", "pin_length": 4},
        )
        self.assertEqual(r.status_code, 400)
        r = self.client.post(
            "/api/archive/security/setup",
            headers=self.alice_h,
            json={"pin": "1234", "confirm_pin": "4321", "pin_length": 4},
        )
        self.assertEqual(r.status_code, 400)

        # Valid 4-digit setup
        r = self.client.post(
            "/api/archive/security/setup",
            headers=self.alice_h,
            json={"pin": "2580", "confirm_pin": "2580", "pin_length": 4, "auto_lock_minutes": 10},
        )
        self.assertEqual(r.status_code, 201)
        data = r.get_json()
        alice_vault_tok = data["vault_token"]
        # Never exposes pin_hash
        self.assertNotIn("pin_hash", str(data))

        # DB stores scrypt hash, never plaintext
        sec = ArchiveVaultSecurity.query.filter_by(user_id=self.alice.id).first()
        self.assertNotEqual(sec.pin_hash, "2580")
        self.assertTrue(sec.pin_hash.startswith("scrypt:"))

        # Unlocked access succeeds for Alice
        r = self.client.get(
            "/api/archive/",
            headers={**self.alice_h, "X-Vault-Token": alice_vault_tok},
        )
        self.assertEqual(r.status_code, 200)

        # Bob CANNOT use Alice's X-Vault-Token
        self.client.post(
            "/api/archive/security/setup",
            headers=self.bob_h,
            json={"pin": "123456", "confirm_pin": "123456", "pin_length": 6},
        )
        r = self.client.get(
            "/api/archive/",
            headers={**self.bob_h, "X-Vault-Token": alice_vault_tok},
        )
        self.assertEqual(r.status_code, 423)

        # Manual lock invalidates token
        r = self.client.post(
            "/api/archive/security/lock",
            headers={**self.alice_h, "X-Vault-Token": alice_vault_tok},
        )
        self.assertEqual(r.status_code, 200)
        r = self.client.get(
            "/api/archive/",
            headers={**self.alice_h, "X-Vault-Token": alice_vault_tok},
        )
        self.assertEqual(r.status_code, 423)

    def test_brute_force_lockout_and_account_password_reset(self):
        self.client.post(
            "/api/archive/security/setup",
            headers=self.alice_h,
            json={"pin": "1357", "confirm_pin": "1357", "pin_length": 4},
        )
        # 4 wrong attempts -> 401; 5th -> 429 lockout
        for _ in range(4):
            r = self.client.post("/api/archive/security/unlock", headers=self.alice_h, json={"pin": "0000"})
            self.assertEqual(r.status_code, 401)
        r = self.client.post("/api/archive/security/unlock", headers=self.alice_h, json={"pin": "0000"})
        self.assertEqual(r.status_code, 429)
        self.assertGreater(r.get_json()["retry_after_seconds"], 0)

        # Reset PIN rejects wrong account password
        r = self.client.post(
            "/api/archive/security/reset-pin",
            headers=self.alice_h,
            json={
                "account_password": "WrongPassword",
                "new_pin": "987654",
                "confirm_pin": "987654",
                "pin_length": 6,
            },
        )
        self.assertEqual(r.status_code, 401)

        # Reset PIN with valid account password succeeds, clears lockout, switches to 6-digit
        r = self.client.post(
            "/api/archive/security/reset-pin",
            headers=self.alice_h,
            json={
                "account_password": "AlicePass!234",
                "new_pin": "987654",
                "confirm_pin": "987654",
                "pin_length": 6,
            },
        )
        self.assertEqual(r.status_code, 200)
        new_tok = r.get_json()["vault_token"]
        r = self.client.get("/api/archive/", headers={**self.alice_h, "X-Vault-Token": new_tok})
        self.assertEqual(r.status_code, 200)

    def test_messaging_inside_archived_chat_keeps_it_archived(self):
        # Archive conversation for Alice
        r = self.client.post(f"/api/conversations/{self.conv.id}/archive", headers=self.alice_h)
        self.assertEqual(r.status_code, 200)

        # Alice sends a message AND Bob replies
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self.alice_h,
            json={"content": "Message while archived"},
        )
        self.assertEqual(r.status_code, 201)
        r = self.client.post(
            f"/api/conversations/{self.conv.id}/messages",
            headers=self.bob_h,
            json={"content": "Incoming reply while archived"},
        )
        self.assertEqual(r.status_code, 201)

        # MUST remain archived in DB!
        mem = ConversationMember.query.filter_by(conversation_id=self.conv.id, user_id=self.alice.id).first()
        self.assertTrue(mem.is_archived)

        # Explicit restore unarchives it
        r = self.client.post(f"/api/conversations/{self.conv.id}/unarchive", headers=self.alice_h)
        self.assertEqual(r.status_code, 200)
        db.session.refresh(mem)
        self.assertFalse(mem.is_archived)


if __name__ == "__main__":
    unittest.main()
