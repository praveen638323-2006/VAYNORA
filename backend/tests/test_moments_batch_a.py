import io
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

from app import create_app
from extensions import db
from models import BlockedUser, Moment, User
from services.attachment_storage import ENCRYPTED_HEADER_MAGIC
from tests.test_helpers import ephemeral_encryption_config

MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)


class MomentsBatchATests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        os.environ["REDIS_URL"] = "disabled"
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-moments-batch-a-secret-key-32-chars!!",
            "SECRET_KEY": "test-moments-batch-a-flask-secret",
            "REDIS_URL": "",
            "MOMENT_UPLOAD_DIR": self.tmpdir.name,
            "MOMENT_MAX_IMAGE_BYTES": 512 * 1024,
            "MOMENT_MAX_VIDEO_BYTES": 1024 * 1024,
            "MOMENT_MAX_VIDEO_SECONDS": 60,
            "MOMENT_EXPIRY_HOURS": 24,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(full_name="Alice", email="alice@moments.test", is_active=True)
        self.alice.set_password("StrongPass123!")
        self.bob = User(full_name="Bob", email="bob@moments.test", is_active=True)
        self.bob.set_password("StrongPass123!")
        db.session.add_all([self.alice, self.bob])
        db.session.commit()

        self.alice_headers = self._auth_headers("alice@moments.test", "StrongPass123!")
        self.bob_headers = self._auth_headers("bob@moments.test", "StrongPass123!")

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()
        self.tmpdir.cleanup()

    def _auth_headers(self, email, password):
        resp = self.client.post("/api/auth/login", json={"email": email, "password": password})
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        token = resp.get_json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    def test_requires_authentication(self):
        self.assertEqual(self.client.get("/api/moments/me").status_code, 401)
        self.assertEqual(self.client.get("/api/moments/config").status_code, 401)
        self.assertEqual(self.client.post("/api/moments", json={"text_content": "Hi"}).status_code, 401)

    def test_create_text_moment_and_expiry_timestamp(self):
        resp = self.client.post(
            "/api/moments",
            json={"text_content": "Hello VAYNORA!", "privacy_mode": "contacts"},
            headers=self.alice_headers,
        )
        self.assertEqual(resp.status_code, 201, resp.get_data(as_text=True))
        moment = resp.get_json()["moment"]
        self.assertEqual(moment["moment_type"], "text")
        self.assertEqual(moment["text_content"], "Hello VAYNORA!")
        self.assertGreater(moment["remaining_seconds"], 23 * 3600)

        me = self.client.get("/api/moments/me", headers=self.alice_headers)
        self.assertEqual(me.status_code, 200)
        self.assertEqual(len(me.get_json()["moments"]), 1)

    def test_photo_upload_encrypted_at_rest_and_served_securely(self):
        resp = self.client.post(
            "/api/moments",
            data={
                "file": (io.BytesIO(MINIMAL_PNG), "sunset.png"),
                "caption": "Golden hour",
                "privacy_mode": "contacts",
            },
            headers=self.alice_headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(resp.status_code, 201, resp.get_data(as_text=True))
        moment_data = resp.get_json()["moment"]
        self.assertEqual(moment_data["moment_type"], "image")
        self.assertTrue(moment_data["is_encrypted"])
        self.assertEqual(moment_data["mime_type"], "image/png")

        row = db.session.get(Moment, moment_data["id"])
        disk_path = Path(self.tmpdir.name) / row.storage_name
        self.assertTrue(disk_path.is_file())
        raw_disk = disk_path.read_bytes()
        self.assertTrue(raw_disk.startswith(ENCRYPTED_HEADER_MAGIC))
        self.assertFalse(raw_disk.startswith(b"\x89PNG"))

        media_resp = self.client.get(f"/api/moments/{row.id}/media", headers=self.alice_headers)
        self.assertEqual(media_resp.status_code, 200)
        self.assertEqual(media_resp.data, MINIMAL_PNG)
        self.assertEqual(media_resp.headers.get("Cache-Control"), "private, no-store")
        self.assertEqual(media_resp.headers.get("X-Content-Type-Options"), "nosniff")

    def test_rejects_mime_spoofing_and_svg(self):
        spoof = self.client.post(
            "/api/moments",
            data={"file": (io.BytesIO(b"<script>alert(1)</script>"), "fake.png")},
            headers=self.alice_headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(spoof.status_code, 400)

        svg = self.client.post(
            "/api/moments",
            data={"file": (io.BytesIO(b"<svg></svg>"), "vector.svg")},
            headers=self.alice_headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(svg.status_code, 400)

    def test_expired_moment_hidden_and_blocked(self):
        row = Moment(
            user_id=self.alice.id,
            moment_type="image",
            storage_name="a" * 32 + ".png",
            mime_type="image/png",
            is_encrypted=True,
            privacy_mode="contacts",
            created_at=datetime.now(timezone.utc) - timedelta(hours=25),
            expires_at=datetime.now(timezone.utc) - timedelta(hours=1),
        )
        db.session.add(row)
        db.session.commit()

        me = self.client.get("/api/moments/me", headers=self.alice_headers)
        self.assertEqual(len(me.get_json()["moments"]), 0)

        media = self.client.get(f"/api/moments/{row.id}/media", headers=self.alice_headers)
        self.assertEqual(media.status_code, 410)

    def test_block_and_delete_permissions(self):
        resp = self.client.post(
            "/api/moments",
            data={"file": (io.BytesIO(MINIMAL_PNG), "private.png")},
            headers=self.alice_headers,
            content_type="multipart/form-data",
        )
        mid = resp.get_json()["moment"]["id"]
        row = db.session.get(Moment, mid)
        disk_path = Path(self.tmpdir.name) / row.storage_name

        # Non-owner cannot delete
        self.assertEqual(self.client.delete(f"/api/moments/{mid}", headers=self.bob_headers).status_code, 403)

        # Blocked user cannot fetch media
        db.session.add(BlockedUser(blocker_id=self.alice.id, blocked_id=self.bob.id))
        db.session.commit()
        self.assertEqual(self.client.get(f"/api/moments/{mid}/media", headers=self.bob_headers).status_code, 403)

        # Owner delete removes file and soft-deletes record
        self.assertEqual(self.client.delete(f"/api/moments/{mid}", headers=self.alice_headers).status_code, 200)
        self.assertFalse(disk_path.exists())
        self.assertEqual(self.client.get(f"/api/moments/{mid}/media", headers=self.alice_headers).status_code, 404)


if __name__ == "__main__":
    unittest.main()
