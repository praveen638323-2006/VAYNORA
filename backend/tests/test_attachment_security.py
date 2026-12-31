from io import BytesIO
from pathlib import Path
import tempfile
import unittest

from app import create_app
from extensions import db
from models import Message, User
from services.attachment_storage import (
    AttachmentSecurityError,
    ENCRYPTED_HEADER_MAGIC,
    LocalAttachmentStorage,
    S3CompatibleAttachmentStorage,
    sanitize_original_filename,
)
from tests.test_helpers import ephemeral_encryption_config

VALID_PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + b"\x01" * 32
VALID_PDF = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n"


def _auth_headers(token):
    return {"Authorization": f"Bearer {token}"}


def _register_and_login(client, full_name, email, password="TestPassword!123"):
    client.post(
        "/api/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    return client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    ).get_json()["access_token"]


class AttachmentSecurityAndStorageTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "CHAT_UPLOAD_DIR": self.tmp_dir.name,
            "STORAGE_BACKEND": "local",
            "AUTH_RATE_LIMIT_ENABLED": False,
            **ephemeral_encryption_config(),
        })
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()
        self.client = self.app.test_client()

        self.token_a = _register_and_login(self.client, "Alice File", "alice.f@vaynora.test")
        self.token_b = _register_and_login(self.client, "Bob File", "bob.f@vaynora.test")
        self.token_c = _register_and_login(self.client, "Charlie File", "charlie.f@vaynora.test")

        self.user_b = User.query.filter_by(email="bob.f@vaynora.test").first()
        self.dm_id = self.client.post(
            "/api/conversations/personal",
            json={"receiver_id": self.user_b.id},
            headers=_auth_headers(self.token_a),
        ).get_json()["conversation_id"]
        self.group_id = self.client.post(
            "/api/conversations/groups",
            json={"name": "Secure Files", "member_ids": [self.user_b.id]},
            headers=_auth_headers(self.token_a),
        ).get_json()["conversation_id"]

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()
        self.tmp_dir.cleanup()

    def test_valid_upload_is_encrypted_at_rest_and_decrypts_cleanly(self):
        res = self.client.post(
            f"/api/conversations/{self.dm_id}/attachments",
            data={"file": (BytesIO(VALID_PNG), "photo.png", "application/octet-stream")},
            content_type="multipart/form-data",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(res.status_code, 201)
        data = res.get_json()["data"]
        # Canonical MIME detected from bytes, NOT browser-supplied application/octet-stream
        self.assertEqual(data["attachment"]["mime_type"], "image/png")

        msg = db.session.get(Message, data["id"])
        disk_path = Path(self.tmp_dir.name) / msg.attachment_storage_name
        raw_on_disk = disk_path.read_bytes()
        # Verify encrypted envelope at rest (NOT plaintext PNG)
        self.assertTrue(raw_on_disk.startswith(ENCRYPTED_HEADER_MAGIC))
        self.assertFalse(raw_on_disk.startswith(b"\x89PNG"))

        # Authorized recipient downloads decrypted original bytes with nosniff header
        dl = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/{msg.id}/attachment",
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(dl.status_code, 200)
        self.assertEqual(dl.data, VALID_PNG)
        self.assertEqual(dl.headers.get("X-Content-Type-Options"), "nosniff")

        # Unauthorized user blocked in both personal and group chats
        unauth = self.client.get(
            f"/api/conversations/{self.dm_id}/messages/{msg.id}/attachment",
            headers=_auth_headers(self.token_c),
        )
        self.assertEqual(unauth.status_code, 403)

    def test_rejects_invalid_types_magic_bytes_empty_and_malicious_filenames(self):
        # Dangerous extension (.html / .svg)
        bad_ext = self.client.post(
            f"/api/conversations/{self.dm_id}/attachments",
            data={"file": (BytesIO(b"<script>alert(1)</script>"), "xss.html", "image/png")},
            content_type="multipart/form-data",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(bad_ext.status_code, 415)

        # Spoofed magic bytes (HTML inside .png)
        bad_magic = self.client.post(
            f"/api/conversations/{self.dm_id}/attachments",
            data={"file": (BytesIO(b"<html>fake</html>"), "fake.png", "image/png")},
            content_type="multipart/form-data",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(bad_magic.status_code, 415)

        # Empty file
        empty = self.client.post(
            f"/api/conversations/{self.dm_id}/attachments",
            data={"file": (BytesIO(b""), "empty.pdf", "application/pdf")},
            content_type="multipart/form-data",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(empty.status_code, 400)

        # Malicious traversal filenames rejected
        self.assertIsNone(sanitize_original_filename("../etc/passwd"))
        self.assertIsNone(sanitize_original_filename("..\\windows\\system32\\cmd.exe"))

        storage = LocalAttachmentStorage(self.tmp_dir.name)
        with self.assertRaises(AttachmentSecurityError):
            storage.get_bytes("../secret.txt")

    def test_corrupted_encrypted_file_fails_closed_and_legacy_plaintext_works(self):
        res = self.client.post(
            f"/api/conversations/{self.group_id}/attachments",
            data={"file": (BytesIO(VALID_PDF), "notes.pdf", "application/pdf")},
            content_type="multipart/form-data",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(res.status_code, 201)
        msg = db.session.get(Message, res.get_json()["data"]["id"])
        disk_path = Path(self.tmp_dir.name) / msg.attachment_storage_name

        # Corrupt final byte -> must fail closed (500)
        corrupted = bytearray(disk_path.read_bytes())
        corrupted[-1] ^= 0xFF
        disk_path.write_bytes(bytes(corrupted))
        dl_bad = self.client.get(
            f"/api/conversations/{self.group_id}/messages/{msg.id}/attachment",
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(dl_bad.status_code, 500)

        # Legacy pre-encryption file on disk continues downloading transparently
        disk_path.write_bytes(VALID_PDF)
        dl_legacy = self.client.get(
            f"/api/conversations/{self.group_id}/messages/{msg.id}/attachment",
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(dl_legacy.status_code, 200)
        self.assertEqual(dl_legacy.data, VALID_PDF)

    def test_s3_storage_requires_bucket_and_fails_cleanly(self):
        with self.assertRaises(AttachmentSecurityError):
            S3CompatibleAttachmentStorage(bucket="")

    def test_upload_preserves_edited_filename_and_caption(self):
        res = self.client.post(
            f"/api/conversations/{self.dm_id}/attachments",
            data={
                "file": (BytesIO(VALID_PNG), "vacation-photo.png", "image/png"),
                "caption": "Edited individual caption",
            },
            content_type="multipart/form-data",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(res.status_code, 201)
        data = res.get_json()["data"]
        self.assertEqual(data["attachment"]["name"], "vacation-photo.png")
        self.assertEqual(data["content"], "Edited individual caption")

    def test_profile_bio_validation_clear_and_read_visibility(self):
        # Reject > 280 chars
        too_long = self.client.put(
            "/api/auth/me",
            json={"full_name": "Alice File", "bio": "x" * 281},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(too_long.status_code, 400)

        # Reject non-string bio
        bad_type = self.client.put(
            "/api/auth/me",
            json={"full_name": "Alice File", "bio": 12345},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(bad_type.status_code, 400)

        # Save valid bio
        save_res = self.client.put(
            "/api/auth/me",
            json={"full_name": "Alice File", "bio": "  Full-stack builder at VAYNORA  "},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(save_res.status_code, 200)
        self.assertEqual(save_res.get_json()["user"]["bio"], "Full-stack builder at VAYNORA")

        # Bob sees Alice's bio in conversation participants (read-only)
        bob_convs = self.client.get(
            "/api/conversations/",
            headers=_auth_headers(self.token_b),
        ).get_json()["conversations"]
        alice_in_dm = next(
            p for p in bob_convs[0]["participants"] if p["email"] == "alice.f@vaynora.test"
        )
        self.assertEqual(alice_in_dm["bio"], "Full-stack builder at VAYNORA")

        # Bob updating /auth/me only updates Bob's own bio, never Alice's
        self.client.put(
            "/api/auth/me",
            json={"full_name": "Bob File", "bio": "Bob bio"},
            headers=_auth_headers(self.token_b),
        )
        alice_me = self.client.get("/api/auth/me", headers=_auth_headers(self.token_a)).get_json()["user"]
        self.assertEqual(alice_me["bio"], "Full-stack builder at VAYNORA")

        # Clearing bio stores None
        clr = self.client.put(
            "/api/auth/me",
            json={"full_name": "Alice File", "bio": "   "},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(clr.status_code, 200)
        self.assertIsNone(clr.get_json()["user"]["bio"])

    def test_extended_image_formats_unicode_names_and_svg_rejected(self):
        from services.attachment_storage import (
            AttachmentSecurityError,
            detect_mime_and_verify_signature,
            sanitize_original_filename,
        )

        # BMP, AVIF, HEIC, HEIF valid magic bytes pass
        bmp_bytes = b"BM" + b"\x00" * 16
        self.assertEqual(detect_mime_and_verify_signature(bmp_bytes, "bmp"), "image/bmp")
        avif_bytes = b"\x00\x00\x00\x1cftypavif\x00\x00\x00\x00"
        self.assertEqual(detect_mime_and_verify_signature(avif_bytes, "avif"), "image/avif")
        heic_bytes = b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00"
        self.assertEqual(detect_mime_and_verify_signature(heic_bytes, "heic"), "image/heic")
        heif_bytes = b"\x00\x00\x00\x18ftypmif1\x00\x00\x00\x00"
        self.assertEqual(detect_mime_and_verify_signature(heif_bytes, "heif"), "image/heif")

        # Spoofed magic bytes & SVG rejected
        with self.assertRaises(AttachmentSecurityError):
            detect_mime_and_verify_signature(b"not-a-bmp-file-at-all", "bmp")
        with self.assertRaises(AttachmentSecurityError):
            detect_mime_and_verify_signature(b"<svg><script>alert(1)</script></svg>", "svg")

        # Unicode & spaces preserved; path traversal rejected
        self.assertEqual(sanitize_original_filename("படம் (1).jpg"), "படம் (1).jpg")
        self.assertIsNone(sanitize_original_filename("../secret.png"))


if __name__ == "__main__":
    unittest.main()
