import os
import tempfile
import unittest

from flask_jwt_extended import create_access_token
from werkzeug.security import generate_password_hash

from app import create_app
from extensions import db
from models import ArchiveVaultSecurity, Conversation, ConversationMember, User


class GroupManagementAndPersonalChatLockTests(unittest.TestCase):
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
            self.owner = self._mk_user("owner@example.com", "Owner User", "OwnerPass123!")
            self.admin = self._mk_user("admin@example.com", "Admin User", "AdminPass123!")
            self.member = self._mk_user("member@example.com", "Member User", "MemberPass123!")
            self.outsider = self._mk_user("outsider@example.com", "Outsider User", "OutPass123!")

            self.owner_id = self.owner.id
            self.admin_id = self.admin.id
            self.member_id = self.member.id
            self.outsider_id = self.outsider.id
            self.owner_tok = create_access_token(identity=str(self.owner_id))
            self.admin_tok = create_access_token(identity=str(self.admin_id))
            self.member_tok = create_access_token(identity=str(self.member_id))
            self.outsider_tok = create_access_token(identity=str(self.outsider_id))

            # Create group with owner + member
            g = Conversation(name="VAYNORA Squad", conversation_type="group", created_by=self.owner_id)
            db.session.add(g)
            db.session.flush()
            db.session.add(ConversationMember(conversation_id=g.id, user_id=self.owner_id, role="admin"))
            db.session.add(ConversationMember(conversation_id=g.id, user_id=self.member_id, role="member"))
            self.group_id = g.id

            # Create personal chat between owner + member
            p = Conversation(conversation_type="personal", created_by=self.owner_id)
            db.session.add(p)
            db.session.flush()
            db.session.add(ConversationMember(conversation_id=p.id, user_id=self.owner_id, role="member"))
            db.session.add(ConversationMember(conversation_id=p.id, user_id=self.member_id, role="member"))
            self.personal_id = p.id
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

    def _mk_user(self, email, name, pw):
        u = User(full_name=name, email=email, password_hash=generate_password_hash(pw), is_active=True)
        db.session.add(u)
        db.session.flush()
        return u

    def _hdr(self, tok, extra=None):
        h = {"Authorization": f"Bearer {tok}"}
        if extra:
            h.update(extra)
        return h

    def test_group_rbac_roles_settings_invitations_and_ownership_transfer(self):
        # Outsider blocked
        r = self.client.get(f"/api/groups/{self.group_id}/manage", headers=self._hdr(self.outsider_tok))
        self.assertEqual(r.status_code, 403)

        # Regular member can view info/members, cannot edit policy or promote
        r = self.client.get(f"/api/groups/{self.group_id}/manage", headers=self._hdr(self.member_tok))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["current_user_role"], "member")
        self.assertEqual(r.get_json()["invitations"], [])

        r = self.client.patch(
            f"/api/groups/{self.group_id}/settings",
            json={"send_messages_policy": "admins"},
            headers=self._hdr(self.member_tok),
        )
        self.assertEqual(r.status_code, 403)

        # Owner adds admin user
        r = self.client.post(
            f"/api/groups/{self.group_id}/members",
            json={"member_ids": [self.admin_id]},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)

        # Owner promotes admin user to admin
        r = self.client.patch(
            f"/api/groups/{self.group_id}/members/{self.admin_id}/role",
            json={"role": "admin"},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["effective_role"], "admin")

        # Admin cannot remove or demote owner
        r = self.client.delete(
            f"/api/groups/{self.group_id}/members/{self.owner_id}",
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 400)

        r = self.client.patch(
            f"/api/groups/{self.group_id}/members/{self.owner_id}/role",
            json={"role": "member"},
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 400)

        # Admin restricts sending messages to admins only
        r = self.client.patch(
            f"/api/groups/{self.group_id}/settings",
            json={"send_messages_policy": "admins", "description": "Core team group"},
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 200)

        # Regular member cannot post when send_messages_policy == admins
        r = self.client.post(
            f"/api/conversations/{self.group_id}/messages",
            json={"content": "Hello!"},
            headers=self._hdr(self.member_tok),
        )
        self.assertEqual(r.status_code, 403)

        # Admin can post
        r = self.client.post(
            f"/api/conversations/{self.group_id}/messages",
            json={"content": "Admin announcement"},
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 201)

        # Pending invitation workflow
        r = self.client.post(
            f"/api/groups/{self.group_id}/invitations",
            json={"user_id": self.outsider_id},
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 201)
        inv_id = r.get_json()["invitation"]["id"]

        r = self.client.post(
            f"/api/groups/{self.group_id}/invitations/{inv_id}/respond",
            json={"decision": "accept"},
            headers=self._hdr(self.outsider_tok),
        )
        self.assertEqual(r.status_code, 200)

        # Report group
        r = self.client.post(
            f"/api/groups/{self.group_id}/report",
            json={"reason": "Test report reason"},
            headers=self._hdr(self.member_tok),
        )
        self.assertEqual(r.status_code, 201)

        # Remove member denies future access
        r = self.client.delete(
            f"/api/groups/{self.group_id}/members/{self.member_id}",
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 200)
        r = self.client.get(
            f"/api/conversations/{self.group_id}/messages",
            headers=self._hdr(self.member_tok),
        )
        self.assertEqual(r.status_code, 403)

        # Non-owner cannot delete or transfer ownership
        r = self.client.delete(f"/api/groups/{self.group_id}", headers=self._hdr(self.admin_tok))
        self.assertEqual(r.status_code, 403)
        r = self.client.post(
            f"/api/groups/{self.group_id}/transfer-ownership",
            json={"new_owner_id": self.admin_id},
            headers=self._hdr(self.admin_tok),
        )
        self.assertEqual(r.status_code, 403)

        # Owner transfers ownership to admin
        r = self.client.post(
            f"/api/groups/{self.group_id}/transfer-ownership",
            json={"new_owner_id": self.admin_id},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)

        # New owner can delete group
        r = self.client.delete(f"/api/groups/{self.group_id}", headers=self._hdr(self.admin_tok))
        self.assertEqual(r.status_code, 200)

    def test_personal_chat_password_independent_lock_unlock_and_archive_isolation(self):
        # Initially not configured -> personal & group chats accessible
        r = self.client.get("/api/personal-chat/security/status", headers=self._hdr(self.owner_tok))
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.get_json()["is_configured"])

        # Mismatch rejected
        r = self.client.post(
            "/api/personal-chat/security/setup",
            json={"password": "MySecretPassword1", "confirm_password": "DifferentPassword"},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 400)

        # Setup succeeds & never exposes hash
        r = self.client.post(
            "/api/personal-chat/security/setup",
            json={"password": "MySecretPassword1", "confirm_password": "MySecretPassword1"},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 201)
        token = r.get_json()["personal_chat_token"]
        self.assertNotIn("password_hash", str(r.get_json()))

        # Confirm Archive Vault PIN remains completely independent (unconfigured)
        with self.app.app_context():
            self.assertIsNone(ArchiveVaultSecurity.query.filter_by(user_id=self.owner_id).first())

        # Enable individual lock on this personal chat for Unified Lock Vault enforcement
        self.assertEqual(
            self.client.post(
                f"/api/lock-vault/conversations/{self.personal_id}/lock",
                json={"is_locked": True},
                headers=self._hdr(self.owner_tok, {"X-Personal-Chat-Token": token}),
            ).status_code,
            200,
        )

        # Direct API access WITHOUT token returns 423 Locked for personal chat
        r = self.client.get(
            f"/api/conversations/{self.personal_id}/messages",
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 423)

        # Conversation list omits locked personal chat when locked, keeps unprotected GROUP accessible
        r = self.client.get("/api/conversations/", headers=self._hdr(self.owner_tok))
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertTrue(data["vault_locked"])
        conv_types = [c["conversation_type"] for c in data["conversations"]]
        self.assertNotIn("personal", conv_types)
        self.assertIn("group", conv_types)

        # Direct access to GROUP remains 200 OK while personal chats are locked
        r = self.client.get(
            f"/api/conversations/{self.group_id}/messages",
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)

        # Direct access WITH valid token succeeds for personal chat
        r = self.client.get(
            f"/api/conversations/{self.personal_id}/messages",
            headers=self._hdr(self.owner_tok, {"X-Personal-Chat-Token": token}),
        )
        self.assertEqual(r.status_code, 200)

        # Immediate lock invalidates token
        r = self.client.post(
            "/api/personal-chat/security/lock",
            headers=self._hdr(self.owner_tok, {"X-Personal-Chat-Token": token}),
        )
        self.assertEqual(r.status_code, 200)
        r = self.client.get(
            f"/api/conversations/{self.personal_id}/messages",
            headers=self._hdr(self.owner_tok, {"X-Personal-Chat-Token": token}),
        )
        self.assertEqual(r.status_code, 423)

        # Incorrect password fails
        r = self.client.post(
            "/api/personal-chat/security/unlock",
            json={"password": "WrongPassword!"},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 401)

        # Correct password unlocks
        r = self.client.post(
            "/api/personal-chat/security/unlock",
            json={"password": "MySecretPassword1"},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)
        tok2 = r.get_json()["personal_chat_token"]

        # Change password
        r = self.client.post(
            "/api/personal-chat/security/change-password",
            json={
                "current_password": "MySecretPassword1",
                "new_password": "NewStrongPassword2",
                "confirm_password": "NewStrongPassword2",
            },
            headers=self._hdr(self.owner_tok, {"X-Personal-Chat-Token": tok2}),
        )
        self.assertEqual(r.status_code, 200)

        # Reset via account password
        r = self.client.post(
            "/api/personal-chat/security/reset-password",
            json={
                "account_password": "OwnerPass123!",
                "new_password": "ResetPassword3!",
                "confirm_password": "ResetPassword3!",
            },
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)

        # Disable protection
        r = self.client.post(
            "/api/personal-chat/security/disable",
            json={"current_password": "ResetPassword3!"},
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)

        r = self.client.get(
            f"/api/conversations/{self.personal_id}/messages",
            headers=self._hdr(self.owner_tok),
        )
        self.assertEqual(r.status_code, 200)


if __name__ == "__main__":
    unittest.main()
