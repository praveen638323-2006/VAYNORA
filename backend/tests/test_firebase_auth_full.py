import os
import sys
import unittest
from unittest.mock import patch

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db  # noqa: E402
from models import User  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class FirebaseFullAuthTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {"poolclass": StaticPool},
            "SECRET_KEY": "s" * 40,
            "JWT_SECRET_KEY": "j" * 40,
            "REDIS_URL": "",
            "MOMENT_CLEANUP_ENABLED": False,
            "AUTH_RATE_LIMIT_ENABLED": False,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def test_google_login_creates_session_and_refresh_works(self):
        claims = {
            "uid": "google-uid-1",
            "email": "guser@example.com",
            "email_verified": True,
            "name": "Google User",
            "firebase": {"sign_in_provider": "google.com"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=claims):
            r = self.client.post("/api/auth/google-login", json={"id_token": "tok"})
            self.assertEqual(r.status_code, 200, r.get_json())
            data = r.get_json()
            self.assertTrue(data["access_token"])
            self.assertTrue(data["csrf_token"])
            self.assertEqual(data["user"]["email"], "guser@example.com")

            # Refresh with CSRF succeeds
            ref = self.client.post("/api/auth/refresh", headers={"X-CSRF-Token": data["csrf_token"]})
            self.assertEqual(ref.status_code, 200)

    def test_google_login_rejects_unverified_and_wrong_provider(self):
        r_missing = self.client.post("/api/auth/google-login", json={})
        self.assertEqual(r_missing.status_code, 400)

        unverified = {
            "uid": "google-uid-2",
            "email": "unv@example.com",
            "email_verified": False,
            "firebase": {"sign_in_provider": "google.com"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=unverified):
            r = self.client.post("/api/auth/google-login", json={"id_token": "tok"})
            self.assertEqual(r.status_code, 403)
            self.assertEqual(r.get_json()["code"], "EMAIL_NOT_VERIFIED")

        wrong_provider = {
            "uid": "phone-uid-1",
            "email": "p@example.com",
            "email_verified": True,
            "firebase": {"sign_in_provider": "phone"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=wrong_provider):
            r = self.client.post("/api/auth/google-login", json={"id_token": "tok"})
            self.assertEqual(r.status_code, 401)

    def test_google_login_safe_link_and_uid_conflict_rejected(self):
        # Create existing local user without firebase_uid
        reg = self.client.post(
            "/api/auth/register",
            json={
                "full_name": "Existing User",
                "email": "existing@example.com",
                "password": "StrongPassword!123",
            },
        )
        self.assertEqual(reg.status_code, 201)

        # Google with verified matching email links cleanly
        claims = {
            "uid": "google-uid-link",
            "email": "existing@example.com",
            "email_verified": True,
            "firebase": {"sign_in_provider": "google.com"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=claims):
            r = self.client.post("/api/auth/google-login", json={"id_token": "tok"})
            self.assertEqual(r.status_code, 200)

        # Different Google UID attempting same email MUST fail (409)
        attacker_claims = {
            "uid": "google-uid-attacker",
            "email": "existing@example.com",
            "email_verified": True,
            "firebase": {"sign_in_provider": "google.com"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=attacker_claims):
            r = self.client.post("/api/auth/google-login", json={"id_token": "tok"})
            self.assertEqual(r.status_code, 409)

    def test_firebase_email_login_blocks_unverified_and_allows_verified(self):
        unverified = {
            "uid": "fb-email-1",
            "email": "verifyme@example.com",
            "email_verified": False,
            "firebase": {"sign_in_provider": "password"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=unverified):
            r = self.client.post("/api/auth/firebase-email-login", json={"id_token": "tok"})
            self.assertEqual(r.status_code, 403)
            self.assertEqual(r.get_json()["code"], "EMAIL_NOT_VERIFIED")

        verified = {
            "uid": "fb-email-1",
            "email": "verifyme@example.com",
            "email_verified": True,
            "firebase": {"sign_in_provider": "password"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=verified):
            r = self.client.post(
                "/api/auth/firebase-email-login",
                json={"id_token": "tok", "full_name": "Verified User"},
            )
            self.assertEqual(r.status_code, 200)
            with self.app.app_context():
                saved = User.query.filter_by(email="verifyme@example.com").first()
                self.assertIsNotNone(saved)
                self.assertEqual(saved.firebase_uid, "fb-email-1")


if __name__ == "__main__":
    unittest.main()
