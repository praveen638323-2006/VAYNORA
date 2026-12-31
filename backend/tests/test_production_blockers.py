import json
import os
import ssl
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from config import Config  # noqa: E402
from extensions import db  # noqa: E402
from services.firebase_service import _build_firebase_credential  # noqa: E402
from services.redis_service import (  # noqa: E402
    build_socketio_redis_url,
    validate_redis_tls_config,
)
from services.transport_security import (  # noqa: E402
    TransportSecurityError,
    resolve_database_tls_settings,
)
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class FirebaseCredentialsTestCase(unittest.TestCase):
    def test_valid_service_account_json_uses_certificate(self):
        fake_sa = {
            "type": "service_account",
            "project_id": "vaynora-staging",
            "private_key": "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n",
            "client_email": "firebase@vaynora-staging.iam.gserviceaccount.com",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
        sentinel_cred = object()
        with patch("services.firebase_service.credentials.Certificate", return_value=sentinel_cred) as mock_cert:
            cred, proj = _build_firebase_credential(json.dumps(fake_sa), "vaynora-staging")
            self.assertIs(cred, sentinel_cred)
            self.assertEqual(proj, "vaynora-staging")
            mock_cert.assert_called_once_with(fake_sa)

    def test_mismatched_project_id_raises(self):
        fake_sa = {"type": "service_account", "project_id": "proj-a"}
        with self.assertRaises(RuntimeError) as ctx:
            _build_firebase_credential(json.dumps(fake_sa), "proj-b")
        self.assertIn("does not match", str(ctx.exception))

    def test_invalid_json_never_exposes_secret(self):
        secret_like = "SUPER_SECRET_RAW_JSON_TOKEN"
        with self.assertRaises(RuntimeError) as ctx:
            _build_firebase_credential(secret_like, "vaynora-staging")
        self.assertNotIn(secret_like, str(ctx.exception))
        self.assertIn("valid JSON", str(ctx.exception))

    def test_adc_fallback_when_json_missing(self):
        sentinel_adc = object()
        with patch("services.firebase_service.credentials.ApplicationDefault", return_value=sentinel_adc) as mock_adc:
            cred, proj = _build_firebase_credential("", "vaynora-b4eb5")
            self.assertIs(cred, sentinel_adc)
            self.assertEqual(proj, "vaynora-b4eb5")
            mock_adc.assert_called_once()


class PostgresTlsTestCase(unittest.TestCase):
    def test_production_missing_sslmode_rejected_with_heroku_hint(self):
        cfg = {
            "IS_PRODUCTION": True,
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@db.example.com:5432/vaynora",
        }
        with self.assertRaises(TransportSecurityError) as ctx:
            resolve_database_tls_settings(cfg)
        self.assertIn("DB_SSL_MODE=verify-full", str(ctx.exception))

    def test_production_rejects_require_and_disable(self):
        for bad_mode in ("disable", "require", "prefer"):
            cfg = {
                "IS_PRODUCTION": True,
                "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@db.example.com:5432/vaynora",
                "DB_SSL_MODE": bad_mode,
            }
            with self.assertRaises(TransportSecurityError):
                resolve_database_tls_settings(cfg)

    def test_valid_verify_full_system_passes(self):
        cfg = {
            "IS_PRODUCTION": True,
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@db.example.com:5432/vaynora",
            "DB_SSL_MODE": "verify-full",
            "DB_SSL_ROOT_CERT": "system",
        }
        res = resolve_database_tls_settings(cfg)
        self.assertEqual(res["sslmode"], "verify-full")
        self.assertEqual(res["connect_args"]["sslrootcert"], "system")

    def test_pem_env_cert_materializes_and_rejects_invalid_pem(self):
        valid_pem = "-----BEGIN CERTIFICATE-----\nMIIBTEST\n-----END CERTIFICATE-----"
        cfg = {
            "IS_PRODUCTION": True,
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@db.example.com:5432/vaynora",
            "DB_SSL_MODE": "verify-full",
            "DB_SSL_ROOT_CERT_PEM": valid_pem,
        }
        res = resolve_database_tls_settings(cfg)
        self.assertTrue(os.path.isfile(res["connect_args"]["sslrootcert"]))

        bad_cfg = dict(cfg, DB_SSL_ROOT_CERT_PEM="not-a-pem")
        with self.assertRaises(TransportSecurityError):
            resolve_database_tls_settings(bad_cfg)


class RedisTlsTestCase(unittest.TestCase):
    def test_rediss_defaults_to_cert_required(self):
        cfg = {
            "IS_PRODUCTION": True,
            "REDIS_URL": "rediss://default:pass@redis.example.com:6380/0",
        }
        res = validate_redis_tls_config(cfg)
        self.assertTrue(res["is_tls"])
        self.assertEqual(res["ssl_kwargs"]["ssl_cert_reqs"], ssl.CERT_REQUIRED)
        self.assertIn("ssl_cert_reqs=required", build_socketio_redis_url(cfg))

    def test_production_rejects_cert_none_and_optional(self):
        for bad_url in (
            "rediss://default:pass@redis.example.com:6380/0?ssl_cert_reqs=none",
            "rediss://default:pass@redis.example.com:6380/0?ssl_cert_reqs=optional",
        ):
            cfg = {"IS_PRODUCTION": True, "REDIS_URL": bad_url}
            with self.assertRaises(ValueError):
                validate_redis_tls_config(cfg)

        cfg_env = {
            "IS_PRODUCTION": True,
            "REDIS_URL": "rediss://default:pass@redis.example.com:6380/0",
            "REDIS_SSL_CERT_REQS": "none",
        }
        with self.assertRaises(ValueError):
            validate_redis_tls_config(cfg_env)

    def test_ca_certs_forwarded_and_missing_file_rejected(self):
        with tempfile.NamedTemporaryFile(suffix=".pem", delete=False) as tmp:
            tmp_path = tmp.name
        try:
            cfg = {
                "IS_PRODUCTION": True,
                "REDIS_URL": "rediss://default:pass@redis.example.com:6380/0",
                "REDIS_SSL_CA_CERTS": tmp_path,
            }
            res = validate_redis_tls_config(cfg)
            self.assertEqual(res["ssl_kwargs"]["ssl_ca_certs"], tmp_path)
            self.assertIn("ssl_ca_certs=", build_socketio_redis_url(cfg))
        finally:
            os.unlink(tmp_path)

        bad_cfg = {
            "IS_PRODUCTION": True,
            "REDIS_URL": "rediss://default:pass@redis.example.com:6380/0",
            "REDIS_SSL_CA_CERTS": os.path.join(tempfile.gettempdir(), "definitely_missing_ca_12345.pem"),
        }
        with self.assertRaises(ValueError):
            validate_redis_tls_config(bad_cfg)


class CrossOriginAuthCsrfTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {"poolclass": StaticPool},
            "SECRET_KEY": "s" * 40,
            "JWT_SECRET_KEY": "j" * 40,
            "JWT_COOKIE_SAMESITE": "None",
            "SESSION_COOKIE_SAMESITE": "None",
            "SESSION_COOKIE_SECURE": True,
            "JWT_COOKIE_SECURE": True,
            "CORS_ORIGINS": ["https://vaynora.pages.dev"],
            "REDIS_URL": "",
            "MOMENT_CLEANUP_ENABLED": False,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def test_production_rejects_samesite_none_without_secure(self):
        cfg = {
            "IS_PRODUCTION": True,
            "DEBUG": False,
            "SECRET_KEY": "a" * 40,
            "JWT_SECRET_KEY": "b" * 40,
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@db.example.com:5432/vaynora",
            "STORAGE_BACKEND": "s3",
            "DB_SSL_MODE": "verify-full",
            "DB_SSL_ROOT_CERT": "system",
            "CORS_ORIGINS": ["https://vaynora.pages.dev"],
            "JWT_COOKIE_SAMESITE": "None",
            "SESSION_COOKIE_SECURE": True,
            "JWT_COOKIE_SECURE": False,
            **ephemeral_encryption_config(),
        }
        with self.assertRaises(RuntimeError) as ctx:
            Config.validate_production(cfg)
        self.assertIn("SameSite=None", str(ctx.exception))

    def test_cross_origin_login_refresh_csrf_and_logout(self):
        origin = "https://vaynora.pages.dev"
        # Register
        reg = self.client.post(
            "/api/auth/register",
            json={
                "full_name": "CORS User",
                "email": "cors_user@example.com",
                "password": "StrongPassword!123",
            },
            headers={"Origin": origin},
        )
        self.assertEqual(reg.status_code, 201, reg.get_json())

        # Login returns csrf_token in body and sets SameSite=None; Secure cookies
        login = self.client.post(
            "/api/auth/login",
            json={"email": "cors_user@example.com", "password": "StrongPassword!123"},
            headers={"Origin": origin},
        )
        self.assertEqual(login.status_code, 200, login.get_json())
        login_data = login.get_json()
        csrf_token = login_data.get("csrf_token")
        self.assertTrue(csrf_token)

        set_cookies = login.headers.getlist("Set-Cookie")
        self.assertTrue(any("vaynora_refresh_token=" in c and "SameSite=None" in c and "Secure" in c for c in set_cookies))
        self.assertTrue(any("vaynora_csrf_token=" in c and "SameSite=None" in c and "Secure" in c for c in set_cookies))

        # Refresh without CSRF header MUST fail (403)
        bad_refresh = self.client.post(
            "/api/auth/refresh",
            headers={"Origin": origin},
        )
        self.assertIn(bad_refresh.status_code, (401, 403))

        # Re-login to obtain fresh cookies, then refresh WITH matching X-CSRF-Token + Origin
        login2 = self.client.post(
            "/api/auth/login",
            json={"email": "cors_user@example.com", "password": "StrongPassword!123"},
            headers={"Origin": origin},
        )
        self.assertEqual(login2.status_code, 200)
        csrf_token2 = login2.get_json()["csrf_token"]

        good_refresh = self.client.post(
            "/api/auth/refresh",
            headers={"Origin": origin, "X-CSRF-Token": csrf_token2},
        )
        self.assertEqual(good_refresh.status_code, 200, good_refresh.get_json())
        self.assertTrue(good_refresh.get_json().get("access_token"))
        self.assertTrue(good_refresh.get_json().get("csrf_token"))

        # Logout clears cookies with SameSite=None; Secure
        access = good_refresh.get_json()["access_token"]
        logout = self.client.post(
            "/api/auth/logout",
            headers={"Origin": origin, "Authorization": f"Bearer {access}"},
        )
        self.assertEqual(logout.status_code, 200)
        logout_cookies = logout.headers.getlist("Set-Cookie")
        self.assertTrue(any("vaynora_refresh_token=" in c and "SameSite=None" in c and "Secure" in c for c in logout_cookies))


if __name__ == "__main__":
    unittest.main()
