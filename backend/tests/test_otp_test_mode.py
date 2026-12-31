import os
import sys
import time
import unittest
from unittest.mock import patch

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from config import Config  # noqa: E402
from extensions import db  # noqa: E402
from services.email_otp_service import (  # noqa: E402
    _otp_store,
    get_mock_email_outbox,
    reset_email_otp_test_state,
)
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class OtpTestModeSafetyTestCase(unittest.TestCase):
    def tearDown(self):
        reset_email_otp_test_state()

    def _base_prod_config(self, **overrides):
        cfg = {
            "IS_PRODUCTION": True,
            "DEBUG": False,
            "SECRET_KEY": "s" * 40,
            "JWT_SECRET_KEY": "j" * 40,
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@db.example.com:5432/vaynora",
            "STORAGE_BACKEND": "s3",
            "DB_SSL_MODE": "verify-full",
            "DB_SSL_ROOT_CERT": "system",
            "CORS_ORIGINS": ["https://vaynora.pages.dev"],
            "JWT_COOKIE_SAMESITE": "None",
            "SESSION_COOKIE_SECURE": True,
            "JWT_COOKIE_SECURE": True,
            **ephemeral_encryption_config(),
        }
        cfg.update(overrides)
        return cfg

    def test_production_refuses_auth_test_mode(self):
        with self.assertRaises(RuntimeError) as ctx:
            Config.validate_production(self._base_prod_config(AUTH_TEST_MODE=True))
        self.assertIn("AUTH_TEST_MODE", str(ctx.exception))

    def test_production_refuses_email_otp_test_code(self):
        with self.assertRaises(RuntimeError) as ctx:
            Config.validate_production(self._base_prod_config(EMAIL_OTP_TEST_CODE="123456"))
        self.assertIn("EMAIL_OTP_TEST_CODE", str(ctx.exception))

    def test_email_otp_endpoints_return_404_when_disabled(self):
        app = create_app({
            "TESTING": True,
            "AUTH_TEST_MODE": False,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {"poolclass": StaticPool},
            "SECRET_KEY": "s" * 40,
            "JWT_SECRET_KEY": "j" * 40,
            "REDIS_URL": "",
            "MOMENT_CLEANUP_ENABLED": False,
            **ephemeral_encryption_config(),
        })
        client = app.test_client()
        self.assertEqual(client.post("/api/auth/email-otp/request", json={"email": "a@example.com"}).status_code, 404)
        self.assertEqual(client.post("/api/auth/email-otp/verify", json={"email": "a@example.com", "code": "123456"}).status_code, 404)


class EmailAndPhoneOtpTestModeTestCase(unittest.TestCase):
    def setUp(self):
        reset_email_otp_test_state()
        self.app = create_app({
            "TESTING": True,
            "AUTH_TEST_MODE": True,
            "EMAIL_OTP_EXPIRY_SECONDS": 60,
            "EMAIL_OTP_MAX_ATTEMPTS": 3,
            "EMAIL_OTP_RESEND_COOLDOWN_SECONDS": 0,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {"poolclass": StaticPool},
            "SECRET_KEY": "s" * 40,
            "JWT_SECRET_KEY": "j" * 40,
            "REDIS_URL": "",
            "MOMENT_CLEANUP_ENABLED": False,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        reset_email_otp_test_state()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def test_email_otp_hashed_single_use_and_no_leak(self):
        req = self.client.post("/api/auth/email-otp/request", json={"email": "dev@example.com"})
        self.assertEqual(req.status_code, 200)
        body = req.get_json()
        self.assertNotIn("code", body)

        outbox = get_mock_email_outbox()
        self.assertEqual(len(outbox), 1)
        code = outbox[0]["code"]
        self.assertEqual(len(code), 6)
        self.assertNotIn(code, str(body))

        # Plaintext OTP must not be stored in _otp_store
        rec = _otp_store["dev@example.com"]
        self.assertNotEqual(rec["otp_hash"], code)
        self.assertNotIn("code", rec)

        # Valid code succeeds once
        ok = self.client.post("/api/auth/email-otp/verify", json={"email": "dev@example.com", "code": code})
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.get_json().get("verified"))

        # Reused code fails
        reused = self.client.post("/api/auth/email-otp/verify", json={"email": "dev@example.com", "code": code})
        self.assertEqual(reused.status_code, 400)
        self.assertEqual(reused.get_json().get("code"), "USED")

    def test_email_otp_attempt_limit_and_expiry(self):
        self.client.post("/api/auth/email-otp/request", json={"email": "limit@example.com"})
        code = get_mock_email_outbox()[-1]["code"]
        wrong = "000000" if code != "000000" else "999999"

        r1 = self.client.post("/api/auth/email-otp/verify", json={"email": "limit@example.com", "code": wrong})
        r2 = self.client.post("/api/auth/email-otp/verify", json={"email": "limit@example.com", "code": wrong})
        r3 = self.client.post("/api/auth/email-otp/verify", json={"email": "limit@example.com", "code": wrong})
        self.assertEqual(r1.status_code, 400)
        self.assertEqual(r2.status_code, 400)
        self.assertEqual(r3.status_code, 429)
        self.assertEqual(r3.get_json().get("code"), "TOO_MANY_ATTEMPTS")

        # Expired code rejected
        self.client.post("/api/auth/email-otp/request", json={"email": "exp@example.com"})
        exp_code = get_mock_email_outbox()[-1]["code"]
        _otp_store["exp@example.com"]["expires_at"] = time.monotonic() - 1
        r_exp = self.client.post("/api/auth/email-otp/verify", json={"email": "exp@example.com", "code": exp_code})
        self.assertEqual(r_exp.status_code, 400)
        self.assertEqual(r_exp.get_json().get("code"), "EXPIRED")

    def test_email_otp_rate_limiting(self):
        codes = []
        for _ in range(6):
            r = self.client.post("/api/auth/email-otp/request", json={"email": "rate@example.com"})
            codes.append(r.status_code)
        self.assertIn(429, codes)

    def test_email_otp_resend_cooldown_and_dev_outbox_localhost_only(self):
        self.app.config["EMAIL_OTP_RESEND_COOLDOWN_SECONDS"] = 60
        r1 = self.client.post(
            "/api/auth/email-otp/request",
            json={"email": "cool@example.com"},
            environ_base={"REMOTE_ADDR": "127.0.0.2"},
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.get_json().get("resend_cooldown_seconds"), 60)

        r2 = self.client.post(
            "/api/auth/email-otp/request",
            json={"email": "cool@example.com"},
            environ_base={"REMOTE_ADDR": "127.0.0.2"},
        )
        self.assertEqual(r2.status_code, 429)
        self.assertEqual(r2.get_json().get("code"), "RESEND_COOLDOWN")
        self.assertTrue(r2.headers.get("Retry-After"))

        # Localhost can inspect mock outbox in AUTH_TEST_MODE
        r_local = self.client.get(
            "/api/auth/email-otp/dev-outbox?email=cool@example.com",
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
        )
        self.assertEqual(r_local.status_code, 200)
        self.assertEqual(len(r_local.get_json().get("messages", [])), 1)

        # Non-localhost remote address MUST get 404
        r_remote = self.client.get(
            "/api/auth/email-otp/dev-outbox?email=cool@example.com",
            environ_base={"REMOTE_ADDR": "203.0.113.10"},
        )
        self.assertEqual(r_remote.status_code, 404)

    def test_firebase_fictional_phone_number_flow_and_jwt_csrf(self):
        claims = {
            "uid": "firebase-test-uid-001",
            "phone_number": "+16505550101",
            "firebase": {"sign_in_provider": "phone"},
        }
        with patch("routes.auth.verify_firebase_id_token", return_value=claims):
            r_reg = self.client.post(
                "/api/auth/phone-login",
                json={
                    "id_token": "mock-firebase-test-token",
                    "full_name": "Test Phone User",
                    "email": "testphone@example.com",
                },
            )
            self.assertEqual(r_reg.status_code, 200)
            data = r_reg.get_json()
            csrf = data["csrf_token"]
            access = data["access_token"]

            # Refresh with CSRF succeeds; without CSRF fails
            self.assertIn(self.client.post("/api/auth/refresh").status_code, (401, 403))
            r_ref = self.client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf})
            self.assertEqual(r_ref.status_code, 200)

            # Logout succeeds
            r_out = self.client.post(
                "/api/auth/logout",
                headers={"Authorization": f"Bearer {access}"},
            )
            self.assertEqual(r_out.status_code, 200)

        # Invalid Firebase phone code / token rejected
        with patch("routes.auth.verify_firebase_id_token", side_effect=ValueError("invalid code")):
            r_bad = self.client.post("/api/auth/phone-login", json={"id_token": "bad-token"})
            self.assertEqual(r_bad.status_code, 401)


if __name__ == "__main__":
    unittest.main()
