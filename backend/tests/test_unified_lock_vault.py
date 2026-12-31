import os
import tempfile
import unittest

from flask_jwt_extended import create_access_token
from werkzeug.security import generate_password_hash

from app import create_app
from extensions import db
from models import Conversation, ConversationMember, User


class UnifiedLockVaultTests(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp(suffix=".db")
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{self.db_path}",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()
            u1 = User(full_name="Alice", email="alice@v.test", password_hash=generate_password_hash("AlicePass1!"), is_active=True)
            u2 = User(full_name="Bob", email="bob@v.test", password_hash=generate_password_hash("BobPass1!"), is_active=True)
            db.session.add_all([u1, u2])
            db.session.flush()
            self.u1_id, self.u2_id = u1.id, u2.id
            self.u1_tok = create_access_token(identity=str(self.u1_id))

            p1 = Conversation(conversation_type="personal", created_by=u1.id)
            p2 = Conversation(conversation_type="personal", created_by=u1.id)
            g1 = Conversation(name="Design Team", conversation_type="group", created_by=u1.id)
            db.session.add_all([p1, p2, g1])
            db.session.flush()
            self.p1_id, self.p2_id, self.g1_id = p1.id, p2.id, g1.id

            db.session.add_all([
                ConversationMember(conversation_id=p1.id, user_id=u1.id, role="member"),
                ConversationMember(conversation_id=p1.id, user_id=u2.id, role="member"),
                ConversationMember(conversation_id=p2.id, user_id=u1.id, role="member"),
                ConversationMember(conversation_id=p2.id, user_id=u2.id, role="member"),
                ConversationMember(conversation_id=g1.id, user_id=u1.id, role="admin"),
                ConversationMember(conversation_id=g1.id, user_id=u2.id, role="member"),
            ])
            db.session.commit()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()
            db.engine.dispose()
        os.close(self.db_fd)
        if os.path.exists(self.db_path):
            try:
                os.remove(self.db_path)
            except PermissionError:
                pass

    def _hdr(self, vault_tok=None):
        h = {"Authorization": f"Bearer {self.u1_tok}"}
        if vault_tok:
            h["X-Personal-Chat-Token"] = vault_tok
        return h

    def test_global_and_individual_lock_priority_and_overview_privacy(self):
        # 1. Setup unified vault password
        r = self.client.post(
            "/api/personal-chat/security/setup",
            json={"password": "VaultPassword123", "confirm_password": "VaultPassword123"},
            headers=self._hdr(),
        )
        self.assertEqual(r.status_code, 201)
        vtok = r.get_json()["personal_chat_token"]

        # 2. Individual lock on p1 AND group g1
        self.assertEqual(
            self.client.post(f"/api/lock-vault/conversations/{self.p1_id}/lock", json={"is_locked": True}, headers=self._hdr(vtok)).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/lock-vault/conversations/{self.g1_id}/lock", json={"is_locked": True}, headers=self._hdr(vtok)).status_code,
            200,
        )

        # 3. Lock vault immediately -> p1 & g1 return 423, p2 stays 200
        self.client.post("/api/lock-vault/lock-all-now", headers=self._hdr(vtok))
        self.assertEqual(self.client.get(f"/api/conversations/{self.p1_id}/messages", headers=self._hdr()).status_code, 423)
        self.assertEqual(self.client.get(f"/api/conversations/{self.g1_id}/messages", headers=self._hdr()).status_code, 423)
        self.assertEqual(self.client.get(f"/api/conversations/{self.p2_id}/messages", headers=self._hdr()).status_code, 200)

        # 4. Overview while locked exposes NO conversation names/lists
        ov = self.client.get("/api/lock-vault/overview", headers=self._hdr()).get_json()
        self.assertFalse(ov["is_unlocked"])
        self.assertEqual(ov["personal_chats"], [])
        self.assertEqual(ov["group_chats"], [])
        self.assertEqual(ov["individually_locked_chats"], [])
        self.assertEqual(ov["individually_locked_count"], 2)

        # 5. Unlock -> enable Global Lock -> lock again -> ALL (including p2) return 423
        vtok2 = self.client.post(
            "/api/personal-chat/security/unlock",
            json={"password": "VaultPassword123"},
            headers=self._hdr(),
        ).get_json()["personal_chat_token"]
        self.assertEqual(
            self.client.post("/api/lock-vault/global-lock", json={"enabled": True}, headers=self._hdr(vtok2)).status_code,
            200,
        )
        self.client.post("/api/lock-vault/lock-all-now", headers=self._hdr(vtok2))
        self.assertEqual(self.client.get(f"/api/conversations/{self.p2_id}/messages", headers=self._hdr()).status_code, 423)
        self.assertEqual(self.client.get("/api/conversations/", headers=self._hdr()).get_json()["total_conversations"], 0)

        # 6. Unlock -> disable Global Lock -> lock again -> p1 & g1 STILL locked, p2 accessible!
        vtok3 = self.client.post(
            "/api/personal-chat/security/unlock",
            json={"password": "VaultPassword123"},
            headers=self._hdr(),
        ).get_json()["personal_chat_token"]
        self.assertEqual(
            self.client.post("/api/lock-vault/global-lock", json={"enabled": False}, headers=self._hdr(vtok3)).status_code,
            200,
        )
        self.client.post("/api/lock-vault/lock-all-now", headers=self._hdr(vtok3))
        self.assertEqual(self.client.get(f"/api/conversations/{self.p1_id}/messages", headers=self._hdr()).status_code, 423)
        self.assertEqual(self.client.get(f"/api/conversations/{self.g1_id}/messages", headers=self._hdr()).status_code, 423)
        self.assertEqual(self.client.get(f"/api/conversations/{self.p2_id}/messages", headers=self._hdr()).status_code, 200)

        # 7. Removing individual lock while locked returns 423
        self.assertEqual(
            self.client.post(f"/api/lock-vault/conversations/{self.p1_id}/lock", json={"is_locked": False}, headers=self._hdr()).status_code,
            423,
        )

        # 8. Group ownership unchanged
        with self.app.app_context():
            g = db.session.get(Conversation, self.g1_id)
            self.assertEqual(g.created_by, self.u1_id)


if __name__ == "__main__":
    unittest.main()
