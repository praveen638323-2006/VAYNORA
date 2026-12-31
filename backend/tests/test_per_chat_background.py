import io
import os
import tempfile
import unittest
from pathlib import Path

os.environ.setdefault("REDIS_URL", "disabled")

from flask_jwt_extended import create_access_token

from app import create_app
from extensions import db
from models import Conversation, ConversationMember, User


# Minimal valid 1x1 PNG bytes
VALID_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


class PerChatBackgroundTestCase(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        db_path = Path(self.tmpdir.name) / "test_bg.db"
        self.upload_dir = Path(self.tmpdir.name) / "uploads"
        self.app = create_app(
            {
                "TESTING": True,
                "SQLALCHEMY_DATABASE_URI": f"sqlite:///{db_path}",
                "JWT_SECRET_KEY": "test-jwt-secret-key-for-per-chat-bg",
                "SECRET_KEY": "test-secret-key-for-per-chat-bg",
                "CHAT_UPLOAD_DIR": str(self.upload_dir),
                "RATELIMIT_ENABLED": False,
            }
        )
        self.client = self.app.test_client()

        with self.app.app_context():
            db.create_all()
            u1 = User(full_name="Alice", email="alice@example.com", password_hash="hashed")
            u2 = User(full_name="Bob", email="bob@example.com", password_hash="hashed")
            u3 = User(full_name="Eve", email="eve@example.com", password_hash="hashed")
            db.session.add_all([u1, u2, u3])
            db.session.flush()

            conv_personal_1 = Conversation(conversation_type="personal", created_by=u1.id)
            conv_personal_2 = Conversation(conversation_type="personal", created_by=u1.id)
            conv_group = Conversation(conversation_type="group", name="Project Team", created_by=u1.id)
            db.session.add_all([conv_personal_1, conv_personal_2, conv_group])
            db.session.flush()

            db.session.add_all([
                ConversationMember(conversation_id=conv_personal_1.id, user_id=u1.id, role="member"),
                ConversationMember(conversation_id=conv_personal_1.id, user_id=u2.id, role="member"),
                ConversationMember(conversation_id=conv_personal_2.id, user_id=u1.id, role="member"),
                ConversationMember(conversation_id=conv_personal_2.id, user_id=u3.id, role="member"),
                ConversationMember(conversation_id=conv_group.id, user_id=u1.id, role="admin"),
                ConversationMember(conversation_id=conv_group.id, user_id=u2.id, role="member"),
            ])
            db.session.commit()

            self.u1_id = u1.id
            self.u2_id = u2.id
            self.u3_id = u3.id
            self.conv_p1_id = conv_personal_1.id
            self.conv_p2_id = conv_personal_2.id
            self.conv_g_id = conv_group.id

            self.t1 = create_access_token(identity=str(u1.id))
            self.t2 = create_access_token(identity=str(u2.id))
            self.t3 = create_access_token(identity=str(u3.id))

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.engine.dispose()
        self.tmpdir.cleanup()

    def _auth(self, token):
        return {"Authorization": f"Bearer {token}"}

    def test_per_conversation_isolation_and_user_privacy(self):
        r1 = self.client.put(
            f"/api/conversations/{self.conv_p1_id}/background",
            json={"mode": "preset", "preset_id": "ocean-breeze", "opacity": 0.6, "fit": "cover", "overlay": "dark"},
            headers=self._auth(self.t1),
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.get_json()["background"]["preset_id"], "ocean-breeze")

        r2 = self.client.put(
            f"/api/conversations/{self.conv_p2_id}/background",
            json={"mode": "preset", "preset_id": "emerald-mist", "opacity": 0.4, "fit": "contain", "overlay": "light"},
            headers=self._auth(self.t1),
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.get_json()["background"]["preset_id"], "emerald-mist")

        rg = self.client.put(
            f"/api/conversations/{self.conv_g_id}/background",
            json={"mode": "preset", "preset_id": "sunset-dusk", "opacity": 0.5, "fit": "cover", "overlay": "dark"},
            headers=self._auth(self.t1),
        )
        self.assertEqual(rg.status_code, 200)
        self.assertEqual(rg.get_json()["background"]["preset_id"], "sunset-dusk")

        # Verify Bob in Personal Chat 1 does NOT see Alice's private background
        rb = self.client.get(
            f"/api/conversations/{self.conv_p1_id}/background",
            headers=self._auth(self.t2),
        )
        self.assertEqual(rb.status_code, 200)
        self.assertEqual(rb.get_json()["background"]["mode"], "default")

        # Verify Eve (non-member) is blocked from Personal Chat 1
        re = self.client.get(
            f"/api/conversations/{self.conv_p1_id}/background",
            headers=self._auth(self.t3),
        )
        self.assertIn(re.status_code, (403, 404))

    def test_upload_custom_image_validate_and_delete(self):
        # Reject invalid content disguised as png
        bad = self.client.post(
            f"/api/conversations/{self.conv_p1_id}/background/upload",
            data={"file": (io.BytesIO(b"not-a-real-png"), "fake.png", "image/png")},
            content_type="multipart/form-data",
            headers=self._auth(self.t1),
        )
        self.assertEqual(bad.status_code, 400)

        # Valid PNG upload
        up = self.client.post(
            f"/api/conversations/{self.conv_p1_id}/background/upload",
            data={
                "file": (io.BytesIO(VALID_PNG_BYTES), "wall.png", "image/png"),
                "fit": "contain",
                "overlay": "dark",
                "opacity": "0.45",
            },
            content_type="multipart/form-data",
            headers=self._auth(self.t1),
        )
        self.assertEqual(up.status_code, 200)
        bg = up.get_json()["background"]
        self.assertEqual(bg["mode"], "custom")
        self.assertEqual(bg["fit"], "contain")

        # Owner can fetch image
        img = self.client.get(
            f"/api/conversations/{self.conv_p1_id}/background/image",
            headers=self._auth(self.t1),
        )
        self.assertEqual(img.status_code, 200)
        self.assertTrue(img.data.startswith(b"\x89PNG"))

        # Other member (Bob) has no custom image set -> 404
        img_other = self.client.get(
            f"/api/conversations/{self.conv_p1_id}/background/image",
            headers=self._auth(self.t2),
        )
        self.assertEqual(img_other.status_code, 404)

        # Delete / reset to default
        rem = self.client.delete(
            f"/api/conversations/{self.conv_p1_id}/background",
            headers=self._auth(self.t1),
        )
        self.assertEqual(rem.status_code, 200)
        self.assertEqual(rem.get_json()["background"]["mode"], "default")

    def test_lock_vault_conversation_preserves_background(self):
        self.client.put(
            f"/api/conversations/{self.conv_p1_id}/background",
            json={"mode": "preset", "preset_id": "royal-violet", "opacity": 0.55, "fit": "cover", "overlay": "dark"},
            headers=self._auth(self.t1),
        )
        with self.app.app_context():
            m = ConversationMember.query.filter_by(
                conversation_id=self.conv_p1_id, user_id=self.u1_id
            ).first()
            m.is_locked = True
            db.session.commit()
            m.is_locked = False
            db.session.commit()

        after = self.client.get(
            f"/api/conversations/{self.conv_p1_id}/background",
            headers=self._auth(self.t1),
        )
        self.assertEqual(after.status_code, 200)
        self.assertEqual(after.get_json()["background"]["preset_id"], "royal-violet")


if __name__ == "__main__":
    unittest.main()
