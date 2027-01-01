import datetime
import ipaddress
import os
import socket
import ssl
import struct
import sys
import tempfile
import threading
import unittest

import psycopg
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from flask.testing import FlaskClient
from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from config import Config  # noqa: E402
from extensions import db, socketio  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from services.transport_security import (  # noqa: E402
    TransportSecurityError,
    build_sqlalchemy_engine_options,
    is_socket_origin_allowed,
    validate_cors_origins,
)
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


def _generate_ca_and_cert(
    tmp_dir,
    prefix,
    common_name="localhost",
    san_dns="localhost",
    days_offset_start=-1,
    days_offset_end=30,
):
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"{prefix}-CA")])
    now = datetime.datetime.now(datetime.timezone.utc)

    ca_pub = ca_key.public_key()
    ca_cert = (
        x509.CertificateBuilder()
        .subject_name(ca_name)
        .issuer_name(ca_name)
        .public_key(ca_pub)
        .serial_number(x509.random_serial_number())
        .not_valid_before(now + datetime.timedelta(days=-2))
        .not_valid_after(now + datetime.timedelta(days=365))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=False,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=True,
                crl_sign=True,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_pub), critical=False)
        .sign(ca_key, hashes.SHA256())
    )

    srv_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    srv_pub = srv_key.public_key()
    srv_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
    san_entries = [x509.DNSName(san_dns)]
    if san_dns == "localhost":
        san_entries.append(x509.IPAddress(ipaddress.ip_address("127.0.0.1")))

    srv_cert = (
        x509.CertificateBuilder()
        .subject_name(srv_name)
        .issuer_name(ca_name)
        .public_key(srv_pub)
        .serial_number(x509.random_serial_number())
        .not_valid_before(now + datetime.timedelta(days=days_offset_start))
        .not_valid_after(now + datetime.timedelta(days=days_offset_end))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=True,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.SubjectAlternativeName(san_entries), critical=False)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(srv_pub), critical=False)
        .add_extension(
            x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_pub),
            critical=False,
        )
        .sign(ca_key, hashes.SHA256())
    )

    ca_path = os.path.join(tmp_dir, f"{prefix}_ca.pem")
    cert_path = os.path.join(tmp_dir, f"{prefix}_srv.pem")
    key_path = os.path.join(tmp_dir, f"{prefix}_srv.key")

    with open(ca_path, "wb") as f:
        f.write(ca_cert.public_bytes(serialization.Encoding.PEM))
    with open(cert_path, "wb") as f:
        f.write(srv_cert.public_bytes(serialization.Encoding.PEM))
    with open(key_path, "wb") as f:
        f.write(
            srv_key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.TraditionalOpenSSL,
                serialization.NoEncryption(),
            )
        )

    return ca_path, cert_path, key_path


def _start_mock_pg_ssl_server(support_tls=False, cert_path=None, key_path=None):
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.bind(("127.0.0.1", 0))
    srv.listen(4)
    port = srv.getsockname()[1]

    def _serve():
        try:
            conn, _ = srv.accept()
            with conn:
                conn.settimeout(3.0)
                header = conn.recv(8)
                # PostgreSQL SSLRequest wire signature: int32 length (8), int32 code (80877103)
                if len(header) == 8 and struct.unpack("!II", header)[1] == 80877103:
                    if not support_tls:
                        conn.sendall(b"N")
                        return
                    conn.sendall(b"S")
                    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                    ctx.load_cert_chain(certfile=cert_path, keyfile=key_path)
                    try:
                        with ctx.wrap_socket(conn, server_side=True) as tls_conn:
                            tls_conn.recv(1024)
                    except ssl.SSLError:
                        pass
        except OSError:
            pass

    thread = threading.Thread(target=_serve, daemon=True)
    thread.start()
    return srv, port, thread


class TransportSecurityTestCase(unittest.TestCase):
    def tearDown(self):
        clear_all_presence()

    def _base_prod_config(self, ca_path):
        return {
            "IS_PRODUCTION": True,
            "DEBUG": False,
            "SECRET_KEY": "prod-test-secret-key-at-least-32-chars",
            "JWT_SECRET_KEY": "prod-test-jwt-secret-key-at-least-32-chars",
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://postgres:secret@db.vaynora.test:5432/vaynora?sslmode=verify-full",
            "DB_SSL_ROOT_CERT": ca_path,
            "STORAGE_BACKEND": "s3",
            "REDIS_URL": "",
            "CORS_ORIGINS": ["https://app.vaynora.test"],
            "TRUST_PROXY_HOPS": 1,
            "ENFORCE_HTTPS": True,
            "ENFORCE_WSS": True,
            "SOCKET_REQUIRE_ORIGIN": True,
            "SESSION_COOKIE_SECURE": True,
            **ephemeral_encryption_config(),
        }

    def test_production_rejects_insecure_db_tls_and_insecure_cors(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            ca_path, _, _ = _generate_ca_and_cert(tmp_dir, "valid")

            for bad_db in (
                "sqlite:///:memory:",
                "postgresql+psycopg://postgres:secret@db.vaynora.test:5432/vaynora",
                "postgresql+psycopg://postgres:secret@db.vaynora.test:5432/vaynora?sslmode=disable",
                "postgresql+psycopg://postgres:secret@db.vaynora.test:5432/vaynora?sslmode=allow",
                "postgresql+psycopg://postgres:secret@db.vaynora.test:5432/vaynora?sslmode=prefer",
                "postgresql+psycopg://postgres:secret@db.vaynora.test:5432/vaynora?sslmode=require",
            ):
                cfg = self._base_prod_config(ca_path)
                cfg["SQLALCHEMY_DATABASE_URI"] = bad_db
                with self.assertRaises(RuntimeError):
                    Config.validate_production(cfg)

            # Missing CA cert path rejected
            cfg_missing_ca = self._base_prod_config(os.path.join(tmp_dir, "missing.pem"))
            with self.assertRaises(RuntimeError):
                Config.validate_production(cfg_missing_ca)

            # Conflicting URL vs DB_SSL_MODE rejected
            cfg_conflict = self._base_prod_config(ca_path)
            cfg_conflict["DB_SSL_MODE"] = "verify-ca"
            with self.assertRaises(RuntimeError):
                Config.validate_production(cfg_conflict)

            # Insecure CORS origins rejected in production
            for bad_origins in (
                ["*"],
                ["http://app.vaynora.test"],
                ["https://app.vaynora.test/path"],
                [],
            ):
                cfg_cors = self._base_prod_config(ca_path)
                cfg_cors["CORS_ORIGINS"] = bad_origins
                with self.assertRaises(RuntimeError):
                    Config.validate_production(cfg_cors)

            # Disabling HTTPS, WSS, or secure cookies in production rejected
            for bad_flag in ("ENFORCE_HTTPS", "ENFORCE_WSS", "SESSION_COOKIE_SECURE"):
                cfg_flag = self._base_prod_config(ca_path)
                cfg_flag[bad_flag] = False
                with self.assertRaises(RuntimeError):
                    Config.validate_production(cfg_flag)

            # Valid config succeeds and merges connect_args
            valid_cfg = self._base_prod_config(ca_path)
            Config.validate_production(valid_cfg)
            opts = build_sqlalchemy_engine_options(valid_cfg)
            self.assertEqual(opts["connect_args"]["sslmode"], "verify-full")
            self.assertEqual(opts["connect_args"]["sslrootcert"], ca_path)

    def test_https_redirect_trusted_proxy_headers_and_cookies(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            ca_path, _, _ = _generate_ca_and_cert(tmp_dir, "valid")
            prod_cfg = self._base_prod_config(ca_path)
            prod_cfg["TESTING"] = True
            prod_app = create_app(prod_cfg)
            client = prod_app.test_client()

            # Cookie security policies enforced in production
            self.assertTrue(prod_app.config["SESSION_COOKIE_SECURE"])
            self.assertTrue(prod_app.config["SESSION_COOKIE_HTTPONLY"])
            self.assertEqual(prod_app.config["SESSION_COOKIE_SAMESITE"], "Lax")
            self.assertTrue(prod_app.config["JWT_COOKIE_SECURE"])
            self.assertEqual(prod_app.config["PREFERRED_URL_SCHEME"], "https")

            # Plain HTTP GET redirects to HTTPS (308)
            get_res = client.get("/api/health", base_url="http://api.vaynora.test")
            self.assertEqual(get_res.status_code, 308)
            self.assertEqual(get_res.headers.get("Location"), "https://api.vaynora.test/api/health")
            self.assertIsNone(get_res.headers.get("Strict-Transport-Security"))

            # Plain HTTP POST returns 403 JSON instead of redirecting credentials
            post_res = client.post(
                "/api/auth/login",
                json={"email": "a@b.com", "password": "pw"},
                base_url="http://api.vaynora.test",
            )
            self.assertEqual(post_res.status_code, 403)
            self.assertFalse(post_res.get_json()["success"])

            # Trusted ProxyFix resolves X-Forwarded-Proto: https -> 200 + HSTS + CSP + CORS
            https_res = client.get(
                "/api/health",
                base_url="http://api.vaynora.test",
                headers={
                    "X-Forwarded-Proto": "https",
                    "X-Forwarded-Host": "api.vaynora.test",
                    "Origin": "https://app.vaynora.test",
                },
            )
            self.assertEqual(https_res.status_code, 200)
            self.assertEqual(
                https_res.headers.get("Strict-Transport-Security"),
                "max-age=31536000; includeSubDomains",
            )
            self.assertEqual(https_res.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(https_res.headers.get("X-Frame-Options"), "DENY")
            self.assertIn("default-src 'none'", https_res.headers.get("Content-Security-Policy", ""))
            self.assertEqual(https_res.headers.get("Access-Control-Allow-Origin"), "https://app.vaynora.test")

            # Disallowed Origin does not receive Access-Control-Allow-Origin
            evil_res = client.get(
                "/api/health",
                base_url="https://api.vaynora.test",
                headers={"Origin": "https://evil.example"},
            )
            self.assertEqual(evil_res.status_code, 200)
            self.assertIsNone(evil_res.headers.get("Access-Control-Allow-Origin"))

            # Untrusted proxy hops (TRUST_PROXY_HOPS=0) MUST ignore spoofed X-Forwarded-Proto
            untrusted_cfg = dict(prod_cfg)
            untrusted_cfg["TRUST_PROXY_HOPS"] = 0
            untrusted_app = create_app(untrusted_cfg)
            spoof_res = untrusted_app.test_client().get(
                "/api/health",
                base_url="http://api.vaynora.test",
                headers={"X-Forwarded-Proto": "https"},
            )
            self.assertEqual(spoof_res.status_code, 308)

    def test_socketio_wss_and_origin_enforcement(self):
        test_app = create_app({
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
            "CORS_ORIGINS": ["https://app.vaynora.test"],
            "TRUST_PROXY_HOPS": 1,
            "ENFORCE_HTTPS": True,
            "ENFORCE_WSS": True,
            "SOCKET_REQUIRE_ORIGIN": True,
            **ephemeral_encryption_config(),
        })
        http_client = test_app.test_client()
        with test_app.app_context():
            db.create_all()

        try:
            reg_res = http_client.post(
                "/api/auth/register",
                base_url="https://api.vaynora.test",
                json={
                    "full_name": "Alice TLS",
                    "email": "alice.tls@vaynora.test",
                    "password": "Password123!",
                },
            )
            self.assertEqual(reg_res.status_code, 201)
            login_res = http_client.post(
                "/api/auth/login",
                base_url="https://api.vaynora.test",
                json={"email": "alice.tls@vaynora.test", "password": "Password123!"},
            )
            token = login_res.get_json()["access_token"]

            class _HttpsFlaskClient(FlaskClient):
                def _request_from_builder_args(self, args, kwargs):
                    kwargs.setdefault("url_scheme", "https")
                    return super()._request_from_builder_args(args, kwargs)

            https_client = _HttpsFlaskClient(test_app, test_app.response_class, True)

            # 1. Plain insecure WS rejected when ENFORCE_WSS=True
            insecure_sock = socketio.test_client(
                test_app,
                auth={"token": token},
                headers={"Origin": "https://app.vaynora.test"},
            )
            self.assertFalse(insecure_sock.is_connected())

            # 2. Unauthorized Origin rejected even over HTTPS/WSS
            bad_origin_sock = socketio.test_client(
                test_app,
                flask_test_client=https_client,
                auth={"token": token},
                headers={"Origin": "https://evil.example"},
            )
            self.assertFalse(bad_origin_sock.is_connected())

            # 3. Missing Origin rejected when SOCKET_REQUIRE_ORIGIN=True
            no_origin_sock = socketio.test_client(
                test_app,
                flask_test_client=https_client,
                auth={"token": token},
            )
            self.assertFalse(no_origin_sock.is_connected())

            # 4. Authorized HTTPS/WSS + allowed Origin + valid JWT succeeds
            good_sock = socketio.test_client(
                test_app,
                flask_test_client=https_client,
                auth={"token": token},
                headers={"Origin": "https://app.vaynora.test"},
            )
            self.assertTrue(good_sock.is_connected())
            good_sock.disconnect()

            # 5. Full WSGI Engine.IO handshake verifies ProxyFix + CORS origin enforcement
            allowed_eio = http_client.get(
                "/socket.io/?EIO=4&transport=polling",
                base_url="http://api.vaynora.test",
                headers={
                    "X-Forwarded-Proto": "https",
                    "Origin": "https://app.vaynora.test",
                },
            )
            self.assertEqual(allowed_eio.status_code, 200)
            self.assertEqual(
                allowed_eio.headers.get("Access-Control-Allow-Origin"),
                "https://app.vaynora.test",
            )

            blocked_eio = http_client.get(
                "/socket.io/?EIO=4&transport=polling",
                base_url="https://api.vaynora.test",
                headers={"Origin": "https://evil.example"},
            )
            self.assertNotEqual(
                blocked_eio.headers.get("Access-Control-Allow-Origin"),
                "https://evil.example",
            )
        finally:
            with test_app.app_context():
                db.session.remove()
                db.drop_all()

    def test_origin_normalization_and_validation_helpers(self):
        self.assertEqual(
            validate_cors_origins(["https://App.Vaynora.test/"], is_production=True),
            ["https://app.vaynora.test"],
        )
        with self.assertRaises(TransportSecurityError):
            validate_cors_origins(["http://localhost:5173"], is_production=True)
        self.assertTrue(
            is_socket_origin_allowed("https://APP.vaynora.test", ["https://app.vaynora.test"], require_origin=True)
        )
        self.assertFalse(
            is_socket_origin_allowed("https://evil.vaynora.test", ["https://app.vaynora.test"], require_origin=True)
        )

    def test_real_tls_handshake_and_invalid_certificate_rejection(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            valid_ca, valid_cert, valid_key = _generate_ca_and_cert(tmp_dir, "valid")
            _, wrong_ca_cert, wrong_ca_key = _generate_ca_and_cert(tmp_dir, "untrusted")
            mismatch_ca, mismatch_cert, mismatch_key = _generate_ca_and_cert(
                tmp_dir, "mismatch", common_name="wrong.vaynora.test", san_dns="wrong.vaynora.test"
            )
            expired_ca, expired_cert, expired_key = _generate_ca_and_cert(
                tmp_dir, "expired", days_offset_start=-10, days_offset_end=-1
            )

            # A. Real TLS socket verification: valid passes, untrusted/mismatch/expired fail
            def _tls_probe(srv_cert, srv_key, client_ca):
                listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                listener.bind(("127.0.0.1", 0))
                listener.listen(1)
                port = listener.getsockname()[1]

                srv_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                srv_ctx.load_cert_chain(certfile=srv_cert, keyfile=srv_key)

                def _accept():
                    try:
                        conn, _ = listener.accept()
                        with conn:
                            try:
                                with srv_ctx.wrap_socket(conn, server_side=True) as tls:
                                    tls.sendall(b"OK")
                            except ssl.SSLError:
                                pass
                    except OSError:
                        pass

                t = threading.Thread(target=_accept, daemon=True)
                t.start()
                try:
                    cli_ctx = ssl.create_default_context(cafile=client_ca)
                    with socket.create_connection(("127.0.0.1", port), timeout=3) as raw:
                        with cli_ctx.wrap_socket(raw, server_hostname="localhost") as tls:
                            return tls.recv(2)
                finally:
                    listener.close()
                    t.join(timeout=2)

            self.assertEqual(_tls_probe(valid_cert, valid_key, valid_ca), b"OK")
            with self.assertRaises(ssl.SSLCertVerificationError):
                _tls_probe(wrong_ca_cert, wrong_ca_key, valid_ca)
            with self.assertRaises(ssl.SSLCertVerificationError):
                _tls_probe(mismatch_cert, mismatch_key, mismatch_ca)
            with self.assertRaises(ssl.SSLCertVerificationError):
                _tls_probe(expired_cert, expired_key, expired_ca)

            # B. Real psycopg verify-full against non-TLS wire socket fails cleanly
            plain_srv, plain_port, plain_thread = _start_mock_pg_ssl_server(support_tls=False)
            try:
                with self.assertRaises(psycopg.OperationalError):
                    psycopg.connect(
                        host="127.0.0.1",
                        port=plain_port,
                        dbname="vaynora",
                        user="postgres",
                        sslmode="verify-full",
                        sslrootcert=valid_ca,
                        connect_timeout=3,
                    )
            finally:
                plain_srv.close()
                plain_thread.join(timeout=2)

            # C. Real psycopg verify-full against untrusted/mismatch/expired TLS cert fails verification
            for bad_cert, bad_key, verify_ca in (
                (wrong_ca_cert, wrong_ca_key, valid_ca),
                (mismatch_cert, mismatch_key, mismatch_ca),
                (expired_cert, expired_key, expired_ca),
            ):
                tls_srv, tls_port, tls_thread = _start_mock_pg_ssl_server(
                    support_tls=True, cert_path=bad_cert, key_path=bad_key
                )
                try:
                    with self.assertRaises(psycopg.OperationalError):
                        psycopg.connect(
                            host="localhost",
                            port=tls_port,
                            dbname="vaynora",
                            user="postgres",
                            sslmode="verify-full",
                            sslrootcert=verify_ca,
                            connect_timeout=3,
                        )
                finally:
                    tls_srv.close()
                    tls_thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
