from datetime import datetime, timedelta, timezone
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from app import create_app
from extensions import db, socketio
from models import BlockedUser, Moment, User
from services.moment_cleanup_service import cleanup_expired_moments
from tests.test_helpers import ephemeral_encryption_config

MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)


class MomentsBatchCTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        os.environ["REDIS_URL"] = "disabled"
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-moments-batch-c-secret-key-32-chars!!",
            "SECRET_KEY": "test-moments-batch-c-flask-secret",
            "REDIS_URL": "",
            "MOMENT_UPLOAD_DIR": self.tmpdir.name,
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.alice = User(full_name="Alice", email="alice@c.test", is_active=True)
        self.alice.set_password("StrongPass123!")
        self.bob = User(full_name="Bob", email="bob@c.test", is_active=True)
        self.bob.set_password("StrongPass123!")
        self.charlie = User(full_name="Charlie", email="charlie@c.test", is_active=True)
        self.charlie.set_password("StrongPass123!")
        db.session.add_all([self.alice, self.bob, self.charlie])
        db.session.commit()

        self.alice_h = self._auth("alice@c.test")
        self.bob_h = self._auth("bob@c.test")
        self.charlie_h = self._auth("charlie@c.test")

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()
        self.tmpdir.cleanup()

    def _auth(self, email):
        r = self.client.post("/api/auth/login", json={"email": email, "password": "StrongPass123!"})
        self.assertEqual(r.status_code, 200)
        return {"Authorization": f"Bearer {r.get_json()['access_token']}"}

    def test_contacts_except_enforced_across_apis_and_socket(self):
        with patch.object(socketio, "emit") as mock_emit:
            r = self.client.post(
                "/api/moments",
                json={
                    "text_content": "Except Charlie",
                    "privacy_mode": "except",
                    "target_user_ids": [self.charlie.id],
                },
                headers=self.alice_h,
            )
            self.assertEqual(r.status_code, 201, r.get_data(as_text=True))
            mid = r.get_json()["moment"]["id"]
            self.assertEqual(r.get_json()["moment"]["privacy_user_ids"], [self.charlie.id])

            rooms = {
                c.kwargs.get("to")
                for c in mock_emit.call_args_list
                if c.args[0] == "moment:created"
            }
            self.assertIn(f"user:{self.bob.id}", rooms)
            self.assertNotIn(f"user:{self.charlie.id}", rooms)

        # Bob allowed; Charlie denied across all APIs
        self.assertEqual(len(self.client.get("/api/moments/feed", headers=self.bob_h).get_json()["groups"]), 1)
        self.assertEqual(len(self.client.get("/api/moments/feed", headers=self.charlie_h).get_json()["groups"]), 0)
        self.assertEqual(self.client.get(f"/api/moments/{mid}", headers=self.charlie_h).status_code, 403)
        self.assertEqual(self.client.post(f"/api/moments/{mid}/view", headers=self.charlie_h).status_code, 403)
        self.assertEqual(self.client.post(f"/api/moments/{mid}/react", json={"emoji": "❤️"}, headers=self.charlie_h).status_code, 403)
        self.assertEqual(self.client.post(f"/api/moments/{mid}/reply", json={"message": "hi"}, headers=self.charlie_h).status_code, 403)

    def test_dynamic_privacy_update_and_block_override(self):
        r = self.client.post(
            "/api/moments",
            json={
                "text_content": "VIP update",
                "privacy_mode": "only",
                "target_user_ids": [self.bob.id],
            },
            headers=self.alice_h,
        )
        mid = r.get_json()["moment"]["id"]

        # Non-owner cannot change privacy
        self.assertEqual(
            self.client.patch(
                f"/api/moments/{mid}/privacy",
                json={"privacy_mode": "contacts"},
                headers=self.bob_h,
            ).status_code,
            403,
        )

        # Switch allowlist from Bob -> Charlie
        with patch.object(socketio, "emit") as mock_emit:
            upd = self.client.patch(
                f"/api/moments/{mid}/privacy",
                json={"privacy_mode": "only", "target_user_ids": [self.charlie.id]},
                headers=self.alice_h,
            )
            self.assertEqual(upd.status_code, 200)
            deleted_rooms = {
                c.kwargs.get("to")
                for c in mock_emit.call_args_list
                if c.args[0] == "moment:deleted"
            }
            created_rooms = {
                c.kwargs.get("to")
                for c in mock_emit.call_args_list
                if c.args[0] == "moment:created"
            }
            self.assertEqual(deleted_rooms, {f"user:{self.bob.id}"})
            self.assertEqual(created_rooms, {f"user:{self.charlie.id}"})

        # Block overrides even 'only' allowlist
        db.session.add(BlockedUser(blocker_id=self.alice.id, blocked_id=self.charlie.id))
        db.session.commit()
        self.assertEqual(self.client.get(f"/api/moments/{mid}", headers=self.charlie_h).status_code, 403)

    def test_invalid_or_nonexistent_contact_ids_rejected(self):
        bad_id = self.client.post(
            "/api/moments",
            json={"text_content": "Bad target", "privacy_mode": "only", "target_user_ids": [99999]},
            headers=self.alice_h,
        )
        self.assertEqual(bad_id.status_code, 400)

        bad_type = self.client.post(
            "/api/moments",
            json={"text_content": "Bad type", "privacy_mode": "except", "target_user_ids": ["abc"]},
            headers=self.alice_h,
        )
        self.assertEqual(bad_type.status_code, 400)

    def test_owner_me_includes_reaction_summary(self):
        r = self.client.post(
            "/api/moments",
            json={"text_content": "Stats check", "privacy_mode": "contacts"},
            headers=self.alice_h,
        )
        mid = r.get_json()["moment"]["id"]
        self.client.post(f"/api/moments/{mid}/react", json={"emoji": "❤️"}, headers=self.bob_h)
        self.client.post(f"/api/moments/{mid}/react", json={"emoji": "❤️"}, headers=self.charlie_h)

        me = self.client.get("/api/moments/me", headers=self.alice_h).get_json()["moments"]
        item = next(m for m in me if m["id"] == mid)
        self.assertEqual(item["reaction_count"], 2)
        self.assertEqual(item["reaction_summary"], {"❤️": 2})

    def test_cleanup_removes_expired_media_and_handles_partial_failures(self):
        up = self.client.post(
            "/api/moments",
            data={"file": (io.BytesIO(MINIMAL_PNG), "expiring.png")},
            headers=self.alice_h,
            content_type="multipart/form-data",
        )
        mid = up.get_json()["moment"]["id"]
        row = db.session.get(Moment, mid)
        disk_path = Path(self.tmpdir.name) / row.storage_name
        self.assertTrue(disk_path.is_file())

        # Expire moment in DB
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        db.session.commit()

        # Expired moment must be blocked even before cleanup runs
        self.assertEqual(self.client.get(f"/api/moments/{mid}/media", headers=self.alice_h).status_code, 410)

        # Simulate transient storage failure -> row kept for safe retry
        with patch("services.moment_cleanup_service.get_moment_storage") as mock_store_fn:
            mock_store = mock_store_fn.return_value
            mock_store.delete.side_effect = RuntimeError("disk busy")
            stats_fail = cleanup_expired_moments(app=self.app)
            self.assertEqual(stats_fail["failed_files"], 1)
            self.assertEqual(stats_fail["deleted_moments"], 0)
            self.assertFalse(db.session.get(Moment, mid).is_deleted)

        # Next cleanup run succeeds and removes encrypted file + soft-deletes DB row
        stats_ok = cleanup_expired_moments(app=self.app)
        self.assertEqual(stats_ok["deleted_moments"], 1)
        self.assertEqual(stats_ok["deleted_files"], 1)
        self.assertTrue(db.session.get(Moment, mid).is_deleted)
        self.assertFalse(disk_path.exists())

    def test_cleanup_skips_shared_media_reference(self):
        shared_name = "b" * 32 + ".png"
        shared_path = Path(self.tmpdir.name) / shared_name
        shared_path.write_bytes(b"encrypted-placeholder")

        expired = Moment(
            user_id=self.alice.id,
            moment_type="image",
            storage_name=shared_name,
            mime_type="image/png",
            created_at=datetime.now(timezone.utc) - timedelta(hours=25),
            expires_at=datetime.now(timezone.utc) - timedelta(hours=1),
        )
        # Note: storage_name has unique constraint in production, so mock the reference check
        db.session.add(expired)
        db.session.commit()

        with patch("services.moment_cleanup_service._is_media_referenced_elsewhere", return_value=True):
            stats = cleanup_expired_moments(app=self.app)
            self.assertEqual(stats["skipped_referenced"], 1)
            self.assertEqual(stats["deleted_files"], 0)
            self.assertTrue(shared_path.exists())


if __name__ == "__main__":
    unittest.main()
