import os
import sys
import tempfile
import unittest

from flask_migrate import upgrade as alembic_upgrade, downgrade as alembic_downgrade
from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from config import Config  # noqa: E402
from extensions import db  # noqa: E402
from models import User  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class ConfigSecurityTestCase(unittest.TestCase):
    def test_production_rejects_weak_secrets_and_debug(self):
        with self.assertRaises(RuntimeError):
            Config.validate_production({
                "IS_PRODUCTION": True,
                "DEBUG": True,
                "SECRET_KEY": "x" * 40,
                "JWT_SECRET_KEY": "y" * 40,
                "SQLALCHEMY_DATABASE_URI": "postgresql://localhost/test",
            })

        with self.assertRaises(RuntimeError):
            Config.validate_production({
                "IS_PRODUCTION": True,
                "DEBUG": False,
                "SECRET_KEY": "vaynora-dev-secret",
                "JWT_SECRET_KEY": "y" * 40,
                "SQLALCHEMY_DATABASE_URI": "postgresql://localhost/test",
            })

        with self.assertRaises(RuntimeError):
            Config.validate_production({
                "IS_PRODUCTION": True,
                "DEBUG": False,
                "SECRET_KEY": "x" * 40,
                "JWT_SECRET_KEY": "y" * 40,
                "SQLALCHEMY_DATABASE_URI": None,
            })


class VaynoraApiBaselineTestCase(unittest.TestCase):
    def setUp(self):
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
        self.client = self.app.test_client()

        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(self, full_name, email, password="Password123!"):
        reg_res = self.client.post("/api/auth/register", json={
            "full_name": full_name,
            "email": email,
            "password": password,
        })
        self.assertEqual(reg_res.status_code, 201, reg_res.get_json())

        login_res = self.client.post("/api/auth/login", json={
            "email": email,
            "password": password,
        })
        self.assertEqual(login_res.status_code, 200, login_res.get_json())
        data = login_res.get_json()
        return data["access_token"], data["user"]

    def _auth_header(self, token):
        return {"Authorization": f"Bearer {token}"}

    def test_health_cors_and_security_headers(self):
        res = self.client.get(
            "/api/health",
            headers={"Origin": "http://127.0.0.1:5173"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers.get("Access-Control-Allow-Origin"), "http://127.0.0.1:5173")
        self.assertEqual(res.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(res.headers.get("X-Frame-Options"), "DENY")

    def test_auth_validation_profile_and_inactive_guard(self):
        bad_email = self.client.post("/api/auth/register", json={
            "full_name": "Alice",
            "email": "not-an-email",
            "password": "Password123!",
        })
        self.assertEqual(bad_email.status_code, 400)

        token, _user = self._register_and_login("Alice", "alice@vaynora.test")

        dup = self.client.post("/api/auth/register", json={
            "full_name": "Alice",
            "email": "alice@vaynora.test",
            "password": "Password123!",
        })
        self.assertEqual(dup.status_code, 409)

        unauth = self.client.get("/api/auth/me")
        self.assertEqual(unauth.status_code, 401)
        self.assertFalse(unauth.get_json()["success"])

        me = self.client.get("/api/auth/me", headers=self._auth_header(token))
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.get_json()["user"]["full_name"], "Alice")

        upd = self.client.put(
            "/api/auth/me",
            headers=self._auth_header(token),
            json={"full_name": "Alice Updated"},
        )
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.get_json()["user"]["full_name"], "Alice Updated")

        # Deactivate user -> existing JWT must be rejected
        with self.app.app_context():
            u = db.session.execute(db.select(User).where(User.email == "alice@vaynora.test")).scalar_one()
            u.is_active = False
            db.session.commit()

        blocked = self.client.get("/api/auth/me", headers=self._auth_header(token))
        self.assertEqual(blocked.status_code, 403)

    def test_personal_messaging_edit_delete_and_updated_at(self):
        token_a, user_a = self._register_and_login("Alice", "alice@vaynora.test")
        token_b, user_b = self._register_and_login("Bob", "bob@vaynora.test")

        # Self chat disallowed
        self_chat = self.client.post(
            "/api/conversations/personal",
            headers=self._auth_header(token_a),
            json={"receiver_id": user_a["id"]},
        )
        self.assertEqual(self_chat.status_code, 400)

        # Create personal chat and verify idempotency
        c1 = self.client.post(
            "/api/conversations/personal",
            headers=self._auth_header(token_a),
            json={"receiver_id": user_b["id"]},
        )
        self.assertEqual(c1.status_code, 201)
        conv_id = c1.get_json()["conversation_id"]

        c2 = self.client.post(
            "/api/conversations/personal",
            headers=self._auth_header(token_b),
            json={"receiver_id": user_a["id"]},
        )
        self.assertEqual(c2.status_code, 200)
        self.assertEqual(c2.get_json()["conversation_id"], conv_id)

        # Send message
        sent = self.client.post(
            f"/api/conversations/{conv_id}/messages",
            headers=self._auth_header(token_a),
            json={"content": "Hello Bob"},
        )
        self.assertEqual(sent.status_code, 201)
        msg_data = sent.get_json()["data"]
        self.assertIsNone(msg_data["updated_at"])
        msg_id = msg_data["id"]

        # Bob cannot edit Alice's message
        forbidden_edit = self.client.put(
            f"/api/conversations/{conv_id}/messages/{msg_id}",
            headers=self._auth_header(token_b),
            json={"content": "Hacked"},
        )
        self.assertEqual(forbidden_edit.status_code, 403)

        # Alice edits message -> updated_at included in PUT and GET
        edited = self.client.put(
            f"/api/conversations/{conv_id}/messages/{msg_id}",
            headers=self._auth_header(token_a),
            json={"content": "Hello Bob (edited)"},
        )
        self.assertEqual(edited.status_code, 200)
        self.assertIsNotNone(edited.get_json()["data"]["updated_at"])

        history = self.client.get(
            f"/api/conversations/{conv_id}/messages",
            headers=self._auth_header(token_b),
        )
        self.assertEqual(history.status_code, 200)
        msgs = history.get_json()["messages"]
        self.assertEqual(len(msgs), 1)
        self.assertEqual(msgs[0]["content"], "Hello Bob (edited)")
        self.assertIsNotNone(msgs[0]["updated_at"])
        self.assertEqual(msgs[0]["sender_name"], "Alice")

        # Delete message
        deleted = self.client.delete(
            f"/api/conversations/{conv_id}/messages/{msg_id}",
            headers=self._auth_header(token_a),
        )
        self.assertEqual(deleted.status_code, 200)

    def test_group_management_and_validation(self):
        token_a, user_a = self._register_and_login("Alice", "alice@vaynora.test")
        token_b, user_b = self._register_and_login("Bob", "bob@vaynora.test")
        token_c, user_c = self._register_and_login("Charlie", "charlie@vaynora.test")

        # Non-string group name must return 400 (not 500)
        bad_group = self.client.post(
            "/api/conversations/groups",
            headers=self._auth_header(token_a),
            json={"name": None, "member_ids": [user_b["id"]]},
        )
        self.assertEqual(bad_group.status_code, 400)

        # Create group
        grp = self.client.post(
            "/api/conversations/groups",
            headers=self._auth_header(token_a),
            json={"name": "Core Team", "member_ids": [user_b["id"]]},
        )
        self.assertEqual(grp.status_code, 201)
        group_id = grp.get_json()["conversation_id"]

        # Bob sends message
        b_msg = self.client.post(
            f"/api/conversations/{group_id}/messages",
            headers=self._auth_header(token_b),
            json={"content": "Hi team"},
        )
        self.assertEqual(b_msg.status_code, 201)
        b_msg_id = b_msg.get_json()["data"]["id"]

        # Admin adds Charlie
        added = self.client.post(
            f"/api/conversations/{group_id}/members",
            headers=self._auth_header(token_a),
            json={"member_ids": [user_c["id"]]},
        )
        self.assertEqual(added.status_code, 200)

        # Non-admin cannot remove members
        non_admin_rm = self.client.delete(
            f"/api/conversations/{group_id}/members/{user_c['id']}",
            headers=self._auth_header(token_b),
        )
        self.assertEqual(non_admin_rm.status_code, 403)

        # Admin removes Bob -> Bob can no longer edit his past message in group
        rm = self.client.delete(
            f"/api/conversations/{group_id}/members/{user_b['id']}",
            headers=self._auth_header(token_a),
        )
        self.assertEqual(rm.status_code, 200)

        removed_edit = self.client.put(
            f"/api/conversations/{group_id}/messages/{b_msg_id}",
            headers=self._auth_header(token_b),
            json={"content": "Should fail"},
        )
        self.assertEqual(removed_edit.status_code, 403)

        # Contact search escapes LIKE wildcards safely
        search_pct = self.client.get(
            "/api/conversations/contacts?q=%",
            headers=self._auth_header(token_a),
        )
        self.assertEqual(search_pct.status_code, 200)
        self.assertEqual(search_pct.get_json()["total_contacts"], 0)


class AlembicMigrationChainTestCase(unittest.TestCase):
    def test_all_migrations_upgrade_and_downgrade_cleanly(self):
        tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        tmp_db.close()
        try:
            app = create_app({
                "TESTING": True,
                "IS_PRODUCTION": False,
                "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp_db.name}",
            })
            migrations_dir = os.path.join(BACKEND_DIR, "migrations")
            with app.app_context():
                alembic_upgrade(directory=migrations_dir, revision="head")
                alembic_downgrade(directory=migrations_dir, revision="base")
                alembic_upgrade(directory=migrations_dir, revision="head")
                db.session.remove()
                db.engine.dispose()
        finally:
            if os.path.exists(tmp_db.name):
                os.remove(tmp_db.name)


if __name__ == "__main__":
    unittest.main()
