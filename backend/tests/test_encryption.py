import base64
import json
import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from config import Config  # noqa: E402
from services.encryption_service import (  # noqa: E402
    DecryptionError,
    EncryptionValidationError,
    NONCE_BYTES,
    decrypt_message,
    encrypt_message,
    get_active_key_version,
    validate_encrypted_payload,
)
from services.key_manager import (  # noqa: E402
    InvalidKeyError,
    MissingKeyError,
    UnknownKeyVersionError,
    build_key_ring_from_dict,
    get_key_ring_summary,
)


def _ephemeral_b64_key(length=32):
    return base64.b64encode(os.urandom(length)).decode("ascii")


class EncryptionAndKeyManagementTestCase(unittest.TestCase):
    def setUp(self):
        self.key_v1 = _ephemeral_b64_key(32)
        self.key_v2 = _ephemeral_b64_key(32)
        self.wrong_key = _ephemeral_b64_key(32)
        self.ring_v1 = build_key_ring_from_dict({"v1": self.key_v1}, "v1")
        self.ring_wrong = build_key_ring_from_dict({"v1": self.wrong_key}, "v1")
        self.ring_multi = build_key_ring_from_dict(
            {"v1": self.key_v1, "v2": self.key_v2},
            "v2",
        )

    def test_encrypt_decrypt_english_tamil_emojis_and_multiline(self):
        samples = [
            "Hello Bob, welcome to VAYNORA encrypted transport!",
            "வணக்கம் VAYNORA! தமிழ் செய்தி குறியாக்க சோதனை.",
            "Status update 🔐🚀✨💬🇮🇳 — verified!",
            "Line 1: Proposal\nLine 2: தமிழ் தகவல்\n\tLine 3: ✅ Approved",
        ]

        for idx, sample in enumerate(samples, start=1):
            encrypted = encrypt_message(
                sample,
                conversation_id=10 + idx,
                sender_id=20 + idx,
                key_ring=self.ring_v1,
            )
            self.assertEqual(encrypted["key_version"], "v1")
            self.assertEqual(encrypted["algorithm"], "AES-256-GCM")

            ct_bytes, nonce_bytes, kv = validate_encrypted_payload(
                encrypted["ciphertext"],
                encrypted["nonce"],
                encrypted["key_version"],
            )
            self.assertEqual(len(nonce_bytes), NONCE_BYTES)
            self.assertGreaterEqual(len(ct_bytes), 16)
            self.assertEqual(kv, "v1")

            decrypted = decrypt_message(
                encrypted["ciphertext"],
                encrypted["nonce"],
                encrypted["key_version"],
                conversation_id=10 + idx,
                sender_id=20 + idx,
                key_ring=self.ring_v1,
            )
            self.assertEqual(decrypted, sample)

    def test_unique_nonces_across_identical_encryptions(self):
        seen_nonces = set()
        seen_ciphertexts = set()

        for _ in range(50):
            encrypted = encrypt_message(
                "Identical message payload",
                conversation_id=5,
                sender_id=9,
                key_ring=self.ring_v1,
            )
            seen_nonces.add(encrypted["nonce"])
            seen_ciphertexts.add(encrypted["ciphertext"])

        self.assertEqual(len(seen_nonces), 50)
        self.assertEqual(len(seen_ciphertexts), 50)

    def test_wrong_key_rejected(self):
        encrypted = encrypt_message(
            "Confidential workspace note",
            conversation_id=12,
            sender_id=34,
            key_ring=self.ring_v1,
        )

        with self.assertRaises(DecryptionError):
            decrypt_message(
                encrypted["ciphertext"],
                encrypted["nonce"],
                encrypted["key_version"],
                conversation_id=12,
                sender_id=34,
                key_ring=self.ring_wrong,
            )

    def test_tampered_ciphertext_rejected(self):
        encrypted = encrypt_message(
            "Transfer approved for $500",
            conversation_id=3,
            sender_id=7,
            key_ring=self.ring_v1,
        )
        raw_ct = bytearray(base64.b64decode(encrypted["ciphertext"]))
        raw_ct[0] ^= 0xFF
        tampered_ct = base64.b64encode(bytes(raw_ct)).decode("ascii")

        with self.assertRaises(DecryptionError):
            decrypt_message(
                tampered_ct,
                encrypted["nonce"],
                encrypted["key_version"],
                conversation_id=3,
                sender_id=7,
                key_ring=self.ring_v1,
            )

    def test_tampered_nonce_and_invalid_nonce_length_rejected(self):
        encrypted = encrypt_message(
            "Tamper test message",
            conversation_id=4,
            sender_id=8,
            key_ring=self.ring_v1,
        )
        raw_nonce = bytearray(base64.b64decode(encrypted["nonce"]))
        raw_nonce[-1] ^= 0x01
        tampered_nonce = base64.b64encode(bytes(raw_nonce)).decode("ascii")

        with self.assertRaises(DecryptionError):
            decrypt_message(
                encrypted["ciphertext"],
                tampered_nonce,
                encrypted["key_version"],
                conversation_id=4,
                sender_id=8,
                key_ring=self.ring_v1,
            )

        short_nonce = base64.b64encode(b"too-short").decode("ascii")
        with self.assertRaises(EncryptionValidationError):
            decrypt_message(
                encrypted["ciphertext"],
                short_nonce,
                encrypted["key_version"],
                conversation_id=4,
                sender_id=8,
                key_ring=self.ring_v1,
            )

    def test_modified_aad_rejected(self):
        encrypted = encrypt_message(
            "Conversation-bound payload",
            conversation_id=101,
            sender_id=202,
            key_ring=self.ring_v1,
        )

        # Wrong conversation_id
        with self.assertRaises(DecryptionError):
            decrypt_message(
                encrypted["ciphertext"],
                encrypted["nonce"],
                encrypted["key_version"],
                conversation_id=999,
                sender_id=202,
                key_ring=self.ring_v1,
            )

        # Wrong sender_id
        with self.assertRaises(DecryptionError):
            decrypt_message(
                encrypted["ciphertext"],
                encrypted["nonce"],
                encrypted["key_version"],
                conversation_id=101,
                sender_id=999,
                key_ring=self.ring_v1,
            )

        # Tampered key_version label (v2 exists in ring_multi, but AAD binds v1)
        with self.assertRaises(DecryptionError):
            decrypt_message(
                encrypted["ciphertext"],
                encrypted["nonce"],
                "v2",
                conversation_id=101,
                sender_id=202,
                key_ring=self.ring_multi,
            )

    def test_unknown_key_version_and_no_plaintext_fallback(self):
        encrypted = encrypt_message(
            "Versioned payload",
            conversation_id=1,
            sender_id=2,
            key_ring=self.ring_v1,
        )

        with self.assertRaises(UnknownKeyVersionError):
            decrypt_message(
                encrypted["ciphertext"],
                encrypted["nonce"],
                "v99",
                conversation_id=1,
                sender_id=2,
                key_ring=self.ring_v1,
            )

        with self.assertRaises(UnknownKeyVersionError):
            encrypt_message(
                "Cannot encrypt under missing key version",
                conversation_id=1,
                sender_id=2,
                key_version="v99",
                key_ring=self.ring_v1,
            )

        # Never silently fall back to plaintext
        with self.assertRaises(EncryptionValidationError):
            decrypt_message(
                "plain text string",
                encrypted["nonce"],
                "v1",
                conversation_id=1,
                sender_id=2,
                key_ring=self.ring_v1,
            )

    def test_invalid_key_lengths_and_malformed_keys_rejected(self):
        for bad_len in (8, 16, 24, 31, 33, 64):
            with self.assertRaises(InvalidKeyError):
                build_key_ring_from_dict({"v1": _ephemeral_b64_key(bad_len)}, "v1")

        with self.assertRaises(InvalidKeyError):
            build_key_ring_from_dict({"v1": "not-valid-base64!!!"}, "v1")

        with self.assertRaises(InvalidKeyError):
            build_key_ring_from_dict({"bad version!": self.key_v1}, "bad version!")

    def test_multiple_key_versions_and_older_key_decryption(self):
        # Encrypt with v1 while v1 is active
        old_encrypted = encrypt_message(
            "Historical v1 message",
            conversation_id=77,
            sender_id=88,
            key_ring=self.ring_v1,
        )
        self.assertEqual(old_encrypted["key_version"], "v1")

        # Rotate active key to v2 while retaining v1 in keyring
        self.assertEqual(get_active_key_version(self.ring_multi), "v2")
        new_encrypted = encrypt_message(
            "Rotated v2 message",
            conversation_id=77,
            sender_id=88,
            key_ring=self.ring_multi,
        )
        self.assertEqual(new_encrypted["key_version"], "v2")

        # Older v1 record still decrypts under ring_multi
        self.assertEqual(
            decrypt_message(
                old_encrypted["ciphertext"],
                old_encrypted["nonce"],
                old_encrypted["key_version"],
                conversation_id=77,
                sender_id=88,
                key_ring=self.ring_multi,
            ),
            "Historical v1 message",
        )
        self.assertEqual(
            decrypt_message(
                new_encrypted["ciphertext"],
                new_encrypted["nonce"],
                new_encrypted["key_version"],
                conversation_id=77,
                sender_id=88,
                key_ring=self.ring_multi,
            ),
            "Rotated v2 message",
        )

        # Safe summary & repr never leak raw keys
        summary = get_key_ring_summary(self.ring_multi)
        self.assertEqual(summary["active_key_version"], "v2")
        self.assertEqual(summary["configured_versions"], ["v1", "v2"])
        self.assertNotIn(self.key_v1, repr(self.ring_multi))
        self.assertNotIn(self.key_v2, json.dumps(summary))

    def test_production_fails_closed_without_keys_and_flask_context_works(self):
        # Missing encryption keys in production fails closed
        with self.assertRaises(MissingKeyError):
            Config.validate_production({
                "IS_PRODUCTION": True,
                "DEBUG": False,
                "SECRET_KEY": "x" * 40,
                "JWT_SECRET_KEY": "y" * 40,
                "SQLALCHEMY_DATABASE_URI": "postgresql://localhost/test",
                "KEY_PROVIDER": "env",
                "MESSAGE_ACTIVE_KEY_VERSION": "",
                "MESSAGE_ENCRYPTION_KEYS": "",
            })

        # Selecting KMS provider without adapter fails closed
        with self.assertRaises(MissingKeyError):
            Config.validate_production({
                "IS_PRODUCTION": True,
                "DEBUG": False,
                "SECRET_KEY": "x" * 40,
                "JWT_SECRET_KEY": "y" * 40,
                "SQLALCHEMY_DATABASE_URI": "postgresql://localhost/test",
                "KEY_PROVIDER": "kms",
            })

        # Valid Flask app config with versioned keys works cleanly inside app context
        app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            "KEY_PROVIDER": "env",
            "MESSAGE_ACTIVE_KEY_VERSION": "v2",
            "MESSAGE_ENCRYPTION_KEYS": json.dumps({
                "v1": self.key_v1,
                "v2": self.key_v2,
            }),
        })

        with app.app_context():
            self.assertEqual(get_active_key_version(), "v2")
            enc = encrypt_message("App context test", conversation_id=1, sender_id=2)
            self.assertEqual(enc["key_version"], "v2")
            self.assertEqual(
                decrypt_message(
                    enc["ciphertext"],
                    enc["nonce"],
                    enc["key_version"],
                    conversation_id=1,
                    sender_id=2,
                ),
                "App context test",
            )


if __name__ == "__main__":
    unittest.main()
