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


class PhoneOtpAuthTestCase(unittest.TestCase):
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

    def test_missing_or_invalid_token_rejected(self):
        r1 = self.client.post("/api/auth/phone-login", json={})
        self.assertEqual(r1.status_code, 400)

        with patch("routes.auth.verify_firebase_id_token", side_effect=ValueError("bad token")):
            r2 = self.client.post("/api/auth/phone-login", json={"id_token": "expired-or-invalid"})
            self.assertEqual(r2.status_code, 401)

    def test_non_phone_provider_rejected(self):
        claims = {
            "uid": "uid-google-1",
            "phone_number": "+919876543210",
            "firebase": {"sign_in_provider": "password"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=claims):
            resp = self.client.post("/api/auth/phone-login", json={"id_token": "tok"})
            self.assertEqual(resp.status_code, 401)

    def test_indian_phone_registration_code_and_login_flow(self):
        claims = {
            "uid": "uid-in-1",
            "phone_number": "+919876543210",
            "firebase": {"sign_in_provider": "phone"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=claims):
            # Step 1: New account requires full_name & email with explicit error code
            r_need = self.client.post(
                "/api/auth/phone-login",
                json={"id_token": "tok", "phone_number": "+14155550199"},  # spoofed phone ignored
            )
            self.assertEqual(r_need.status_code, 400)
            self.assertEqual(r_need.get_json().get("code"), "PHONE_REGISTRATION_REQUIRED")

            # Step 2: Complete registration (spoofed phone still ignored; token phone saved)
            r_reg = self.client.post(
                "/api/auth/phone-login",
                json={
                    "id_token": "tok",
                    "phone_number": "+14155550199",
                    "full_name": "Arun Kumar",
                    "email": "arun@example.com",
                },
            )
            self.assertEqual(r_reg.status_code, 200, r_reg.get_json())
            data = r_reg.get_json()
            self.assertTrue(data.get("access_token"))
            self.assertTrue(data.get("csrf_token"))
            with self.app.app_context():
                saved = User.query.filter_by(email="arun@example.com").first()
                self.assertIsNotNone(saved)
                self.assertEqual(saved.phone_number, "+919876543210")

            # Step 3: Repeat login by UID succeeds immediately
            r_login = self.client.post("/api/auth/phone-login", json={"id_token": "tok"})
            self.assertEqual(r_login.status_code, 200)

    def test_international_phone_and_non_enumerating_conflict(self):
        uk_claims = {
            "uid": "uid-uk-1",
            "phone_number": "+447700900123",
            "firebase": {"sign_in_provider": "phone"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=uk_claims):
            r_uk = self.client.post(
                "/api/auth/phone-login",
                json={"id_token": "tok", "full_name": "UK User", "email": "uk@example.com"},
            )
            self.assertEqual(r_uk.status_code, 200)
            with self.app.app_context():
                saved_uk = User.query.filter_by(email="uk@example.com").first()
                self.assertIsNotNone(saved_uk)
                self.assertEqual(saved_uk.phone_number, "+447700900123")

        # Same phone with a different UID must return non-enumerating 409
        spoof_uid_claims = {
            "uid": "uid-attacker-9",
            "phone_number": "+447700900123",
            "firebase": {"sign_in_provider": "phone"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=spoof_uid_claims):
            r_dup = self.client.post("/api/auth/phone-login", json={"id_token": "tok"})
            self.assertEqual(r_dup.status_code, 409)
            self.assertNotIn("already linked", r_dup.get_json()["message"].lower())

        # Same UID with a different phone must fail (409)
        mismatch_claims = {
            "uid": "uid-uk-1",
            "phone_number": "+447700900999",
            "firebase": {"sign_in_provider": "phone"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=mismatch_claims):
            r_mis = self.client.post("/api/auth/phone-login", json={"id_token": "tok"})
            self.assertEqual(r_mis.status_code, 409)


if __name__ == "__main__":
    unittest.main()
