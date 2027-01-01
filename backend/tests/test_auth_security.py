import os
import re
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models import WorkspaceInvitation  # noqa: E402
from services.auth_security_service import clear_auth_rate_limits  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class AuthHardeningM7TestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "m7-test-secret-key-at-least-32-characters",
            "JWT_SECRET_KEY": "m7-test-jwt-secret-key-at-least-32-chars",
            "REDIS_URL": "",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            "AUTH_LOGIN_MAX_FAILURES": 4,
            **ephemeral_encryption_config(),
        })
        clear_auth_rate_limits()
        clear_all_presence()
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        clear_auth_rate_limits()
        clear_all_presence()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register(self, name, email, password="Password123!", account_type="personal"):
        return self.client.post("/api/auth/register", json={
            "full_name": name,
            "email": email,
            "password": password,
            "account_type": account_type,
        })

    def _login(self, email, password="Password123!", client=None, user_agent="VaynoraTestBrowser/1.0"):
        cli = client or self.client
        return cli.post(
            "/api/auth/login",
            json={"email": email, "password": password},
            headers={"User-Agent": user_agent},
        )

    def test_password_strength_and_change_password_revokes_other_sessions(self):
        weak_res = self._register("Weak User", "weak@vaynora.test", password="password123")
        self.assertEqual(weak_res.status_code, 400)

        single_class = self._register("Alpha Only", "alpha@vaynora.test", password="onlylowercaseletters")
        self.assertEqual(single_class.status_code, 400)

        ok_res = self._register("Alice", "alice@vaynora.test", password="Password123!")
        self.assertEqual(ok_res.status_code, 201)

        s1 = self._login("alice@vaynora.test", user_agent="SessionOne").get_json()
        s2 = self._login("alice@vaynora.test", user_agent="SessionTwo").get_json()

        # Change password on session 1 -> rejects weak new password, succeeds on strong
        bad_pw = self.client.post(
            "/api/auth/change-password",
            json={"current_password": "Password123!", "new_password": "12345678"},
            headers={"Authorization": f"Bearer {s1['access_token']}"},
        )
        self.assertEqual(bad_pw.status_code, 400)

        ok_pw = self.client.post(
            "/api/auth/change-password",
            json={"current_password": "Password123!", "new_password": "NewStrongPass!99"},
            headers={"Authorization": f"Bearer {s1['access_token']}"},
        )
        self.assertEqual(ok_pw.status_code, 200)
        self.assertEqual(ok_pw.get_json()["revoked_other_sessions"], 1)

        # Session 1 still works; Session 2 is immediately revoked
        me1 = self.client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {s1['access_token']}"},
        )
        self.assertEqual(me1.status_code, 200)

        me2 = self.client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {s2['access_token']}"},
        )
        self.assertEqual(me2.status_code, 401)

    def test_refresh_rotation_reuse_detection_and_csrf_protection(self):
        self.assertEqual(self._register("Bob", "bob@vaynora.test").status_code, 201)
        cookie_client = self.app.test_client()
        login_res = self._login("bob@vaynora.test", client=cookie_client)
        self.assertEqual(login_res.status_code, 200)
        login_data = login_res.get_json()

        refresh_1 = login_data["refresh_token"]
        csrf_1 = login_data["csrf_token"]

        # Cookie-based refresh without X-CSRF-Token rejected (403)
        no_csrf = cookie_client.post(
            "/api/auth/refresh",
            headers={"Origin": "http://localhost:5173"},
        )
        self.assertEqual(no_csrf.status_code, 403)

        # Cookie-based refresh with mismatched CSRF rejected (403)
        bad_csrf = cookie_client.post(
            "/api/auth/refresh",
            headers={"Origin": "http://localhost:5173", "X-CSRF-Token": "wrong-token"},
        )
        self.assertEqual(bad_csrf.status_code, 403)

        # Cookie-based refresh with matching CSRF + allowed Origin rotates cleanly
        ok_refresh = cookie_client.post(
            "/api/auth/refresh",
            headers={"Origin": "http://localhost:5173", "X-CSRF-Token": csrf_1},
        )
        self.assertEqual(ok_refresh.status_code, 200)
        rotated_data = ok_refresh.get_json()
        refresh_2 = rotated_data["refresh_token"]
        access_2 = rotated_data["access_token"]
        self.assertNotEqual(refresh_1, refresh_2)

        # Reuse attack: replaying already-rotated refresh_1 invalidates entire session family!
        replay_res = self.client.post("/api/auth/refresh", json={"refresh_token": refresh_1})
        self.assertEqual(replay_res.status_code, 401)
        self.assertIn("reuse", replay_res.get_json()["message"].lower())

        # Both the newest rotated refresh_2 AND access_2 are now invalidated
        blocked_r2 = self.client.post("/api/auth/refresh", json={"refresh_token": refresh_2})
        self.assertEqual(blocked_r2.status_code, 401)

        blocked_a2 = self.client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {access_2}"},
        )
        self.assertEqual(blocked_a2.status_code, 401)

    def test_session_management_revocation_and_socketio_blocklist(self):
        self.assertEqual(self._register("Carol", "carol@vaynora.test").status_code, 201)
        self.assertEqual(self._register("Mallory", "mallory@vaynora.test").status_code, 201)

        c1 = self._login("carol@vaynora.test", user_agent="Laptop Chrome").get_json()
        c2 = self._login("carol@vaynora.test", user_agent="Phone Safari").get_json()
        c3 = self._login("carol@vaynora.test", user_agent="Tablet Edge").get_json()
        m1 = self._login("mallory@vaynora.test", user_agent="Attacker").get_json()

        # List sessions from c1 -> sees 3 sessions, only c1 marked is_current
        sess_res = self.client.get(
            "/api/auth/sessions",
            headers={"Authorization": f"Bearer {c1['access_token']}"},
        )
        self.assertEqual(sess_res.status_code, 200)
        sessions = sess_res.get_json()["sessions"]
        self.assertEqual(len(sessions), 3)
        current_flags = [s["session_id"] for s in sessions if s["is_current"]]
        self.assertEqual(current_flags, [c1["session"]["session_id"]])

        # Cross-user session revocation blocked (Mallory cannot revoke Carol's session)
        evil_del = self.client.delete(
            f"/api/auth/sessions/{c2['session']['session_id']}",
            headers={"Authorization": f"Bearer {m1['access_token']}"},
        )
        self.assertEqual(evil_del.status_code, 404)

        # Revoke single session c2 -> REST & Socket.IO immediately reject c2
        del_res = self.client.delete(
            f"/api/auth/sessions/{c2['session']['session_id']}",
            headers={"Authorization": f"Bearer {c1['access_token']}"},
        )
        self.assertEqual(del_res.status_code, 200)

        self.assertEqual(
            self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {c2['access_token']}"}).status_code,
            401,
        )
        revoked_sock = socketio.test_client(self.app, auth={"token": c2["access_token"]})
        self.assertFalse(revoked_sock.is_connected())

        # Revoke all other sessions from c1 -> c3 revoked while c1 stays active
        revoke_others = self.client.post(
            "/api/auth/sessions/revoke-others",
            headers={"Authorization": f"Bearer {c1['access_token']}"},
        )
        self.assertEqual(revoke_others.status_code, 200)
        self.assertEqual(revoke_others.get_json()["revoked_count"], 1)
        self.assertEqual(
            self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {c3['access_token']}"}).status_code,
            401,
        )
        self.assertEqual(
            self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {c1['access_token']}"}).status_code,
            200,
        )

        # Active socket on c1 disconnects cleanly on logout / blocklist
        active_sock = socketio.test_client(self.app, auth={"token": c1["access_token"]})
        self.assertTrue(active_sock.is_connected())

        logout_res = self.client.post(
            "/api/auth/logout",
            headers={"Authorization": f"Bearer {c1['access_token']}"},
        )
        self.assertEqual(logout_res.status_code, 200)
        self.assertEqual(
            self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {c1['access_token']}"}).status_code,
            401,
        )
        reconnect_sock = socketio.test_client(self.app, auth={"token": c1["access_token"]})
        self.assertFalse(reconnect_sock.is_connected())

    def test_login_bruteforce_lockout_and_invitation_token_hashing(self):
        reg = self._register("Owner", "owner@vaynora.test", account_type="business")
        self.assertEqual(reg.status_code, 201)

        # 3 failures return 401; 4th failure triggers 429 lockout
        for attempt in range(3):
            bad = self._login("owner@vaynora.test", password=f"WrongPass{attempt}!")
            self.assertEqual(bad.status_code, 401)

        locked = self._login("owner@vaynora.test", password="WrongPass3!")
        self.assertEqual(locked.status_code, 429)
        self.assertIsNotNone(locked.headers.get("Retry-After"))

        # Even correct password is blocked during active lockout
        blocked_valid = self._login("owner@vaynora.test", password="Password123!")
        self.assertEqual(blocked_valid.status_code, 429)

        clear_auth_rate_limits()
        owner_login = self._login("owner@vaynora.test", password="Password123!")
        self.assertEqual(owner_login.status_code, 200)
        token = owner_login.get_json()["access_token"]

        ws_res = self.client.post(
            "/api/workspaces/",
            json={"name": "Secure Corp"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(ws_res.status_code, 201)
        ws_id = ws_res.get_json()["workspace"]["id"]

        inv_res = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            json={"email": "invitee@vaynora.test", "role": "agent"},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(inv_res.status_code, 201)

        with self.app.app_context():
            inv = db.session.query(WorkspaceInvitation).filter_by(workspace_id=ws_id).one()
            self.assertIsNotNone(inv.token_hash)
            self.assertRegex(inv.token_hash, r"^[0-9a-f]{64}$")
            self.assertEqual(inv.token, inv.token_hash)

    def test_avatar_upload_validation_and_authenticated_serving(self):
        import io
        import tempfile

        with tempfile.TemporaryDirectory() as tmp_dir:
            self.app.config["AVATAR_UPLOAD_DIR"] = tmp_dir
            self.assertEqual(self._register("Avatar User", "avatar@vaynora.test").status_code, 201)
            login_data = self._login("avatar@vaynora.test").get_json()
            token = login_data["access_token"]
            user_id = login_data["user"]["id"]
            headers = {"Authorization": f"Bearer {token}"}

            # Reject unsupported extension
            bad_ext = self.client.post(
                "/api/auth/me/avatar",
                headers=headers,
                data={"avatar": (io.BytesIO(b"not-an-image"), "evil.svg")},
                content_type="multipart/form-data",
            )
            self.assertEqual(bad_ext.status_code, 415)

            # Reject spoofed PNG (wrong magic bytes)
            spoofed = self.client.post(
                "/api/auth/me/avatar",
                headers=headers,
                data={"avatar": (io.BytesIO(b"GIF89a-fake-png"), "fake.png")},
                content_type="multipart/form-data",
            )
            self.assertEqual(spoofed.status_code, 415)

            # Accept valid PNG magic bytes
            valid_png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
            ok_res = self.client.post(
                "/api/auth/me/avatar",
                headers=headers,
                data={"avatar": (io.BytesIO(valid_png), "profile.png")},
                content_type="multipart/form-data",
            )
            self.assertEqual(ok_res.status_code, 200)
            pic_url = ok_res.get_json()["user"]["profile_picture"]
            self.assertTrue(pic_url.startswith(f"/api/auth/users/{user_id}/avatar?v="))

            # Unauthenticated fetch is blocked (401)
            unauth = self.client.get(pic_url)
            self.assertEqual(unauth.status_code, 401)

            # Authenticated fetch succeeds with image/png
            authed = self.client.get(pic_url, headers=headers)
            try:
                self.assertEqual(authed.status_code, 200)
                self.assertEqual(authed.mimetype, "image/png")
                self.assertEqual(authed.data, valid_png)
            finally:
                authed.close()


if __name__ == "__main__":
    unittest.main()
