import io
import os
import sys
import tempfile
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from services.call_service import clear_all_calls  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class WebRTCSignalingAndUploadsTestCase(unittest.TestCase):
    def setUp(self):
        clear_all_calls()
        clear_all_presence()
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "webrtc-test-secret-key-at-least-32-chars",
            "JWT_SECRET_KEY": "webrtc-test-jwt-secret-key-at-least-32-ch",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            **ephemeral_encryption_config(),
        })
        self.http_client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        clear_all_calls()
        clear_all_presence()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(self, name, email):
        self.http_client.post("/api/auth/register", json={
            "full_name": name,
            "email": email,
            "password": "Password123!",
        })
        res = self.http_client.post("/api/auth/login", json={
            "email": email,
            "password": "Password123!",
        })
        data = res.get_json()
        return data["access_token"], data["user"]

    def test_voice_and_video_call_signaling_auth_and_cleanup(self):
        tok_a, _user_a = self._register_and_login("Alice", "alice.rtc@vaynora.test")
        tok_b, user_b = self._register_and_login("Bob", "bob.rtc@vaynora.test")
        tok_e, _user_e = self._register_and_login("Eve", "eve.rtc@vaynora.test")

        conv_res = self.http_client.post(
            "/api/conversations/personal",
            json={"receiver_id": user_b["id"]},
            headers={"Authorization": f"Bearer {tok_a}"},
        )
        conv_id = conv_res.get_json()["conversation_id"]

        cli_a = socketio.test_client(self.app, auth={"token": tok_a})
        cli_b = socketio.test_client(self.app, auth={"token": tok_b})
        cli_e = socketio.test_client(self.app, auth={"token": tok_e})
        self.assertTrue(cli_a.is_connected())
        self.assertTrue(cli_b.is_connected())
        self.assertTrue(cli_e.is_connected())

        # Clear initial events
        cli_a.get_received()
        cli_b.get_received()
        cli_e.get_received()

        # Unauthorized non-member (Eve) cannot initiate call on Alice/Bob's chat
        unauth_offer = cli_e.emit(
            "call:offer",
            {
                "call_id": "call-evil",
                "conversation_id": conv_id,
                "call_type": "audio",
                "offer": {"type": "offer", "sdp": "v=0"},
            },
            callback=True,
        )
        self.assertFalse(unauth_offer["success"])

        # Alice initiates voice call
        offer_ack = cli_a.emit(
            "call:offer",
            {
                "call_id": "call-1",
                "conversation_id": conv_id,
                "call_type": "audio",
                "offer": {"type": "offer", "sdp": "v=0\r\n"},
            },
            callback=True,
        )
        self.assertTrue(offer_ack["success"])

        b_events = cli_b.get_received()
        self.assertTrue(any(e["name"] == "call:offer" and e["args"][0]["call_id"] == "call-1" for e in b_events))
        # Eve must NOT receive the private call offer
        self.assertEqual(cli_e.get_received(), [])

        # Duplicate / busy call rejected
        dup_ack = cli_a.emit(
            "call:offer",
            {
                "call_id": "call-dup",
                "conversation_id": conv_id,
                "call_type": "video",
                "offer": {"type": "offer", "sdp": "v=0\r\n"},
            },
            callback=True,
        )
        self.assertFalse(dup_ack["success"])

        # Unauthorized Eve cannot answer or send ICE candidates
        self.assertFalse(
            cli_e.emit("call:answer", {"call_id": "call-1", "answer": {"type": "answer", "sdp": "v=0"}}, callback=True)["success"]
        )
        self.assertFalse(
            cli_e.emit("call:ice-candidate", {"call_id": "call-1", "candidate": {"candidate": "x"}}, callback=True)["success"]
        )

        # Bob answers and exchanges ICE candidate
        ans_ack = cli_b.emit(
            "call:answer",
            {"call_id": "call-1", "answer": {"type": "answer", "sdp": "v=0\r\n"}},
            callback=True,
        )
        self.assertTrue(ans_ack["success"])
        a_events = cli_a.get_received()
        self.assertTrue(any(e["name"] == "call:answer" for e in a_events))

        ice_ack = cli_a.emit(
            "call:ice-candidate",
            {"call_id": "call-1", "candidate": {"candidate": "candidate:1"}},
            callback=True,
        )
        self.assertTrue(ice_ack["success"])
        self.assertTrue(any(e["name"] == "call:ice-candidate" for e in cli_b.get_received()))

        # Disconnect by Alice ends active call and notifies Bob
        cli_a.disconnect()
        b_after_disc = cli_b.get_received()
        self.assertTrue(
            any(e["name"] == "call:end" and e["args"][0]["reason"] == "disconnected" for e in b_after_disc)
        )

        # New video call + reject flow works cleanly after cleanup
        cli_a2 = socketio.test_client(self.app, auth={"token": tok_a})
        cli_a2.get_received()
        cli_b.get_received()
        vid_ack = cli_a2.emit(
            "call:offer",
            {
                "call_id": "call-video-2",
                "conversation_id": conv_id,
                "call_type": "video",
                "offer": {"type": "offer", "sdp": "v=0\r\n"},
            },
            callback=True,
        )
        self.assertTrue(vid_ack["success"])
        rej_ack = cli_b.emit("call:reject", {"call_id": "call-video-2", "reason": "rejected"}, callback=True)
        self.assertTrue(rej_ack["success"])
        self.assertTrue(any(e["name"] == "call:reject" for e in cli_a2.get_received()))

        cli_a2.disconnect()
        cli_b.disconnect()
        cli_e.disconnect()

    def test_upload_file_signature_validation(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            self.app.config["CHAT_UPLOAD_DIR"] = tmp_dir
            tok_a, _user_a = self._register_and_login("Alice", "alice.sig@vaynora.test")
            _tok_b, user_b = self._register_and_login("Bob", "bob.sig@vaynora.test")
            headers = {"Authorization": f"Bearer {tok_a}"}

            conv_id = self.http_client.post(
                "/api/conversations/personal",
                json={"receiver_id": user_b["id"]},
                headers=headers,
            ).get_json()["conversation_id"]

            # Spoofed PNG signature rejected (415)
            bad_png = self.http_client.post(
                f"/api/conversations/{conv_id}/attachments",
                headers=headers,
                data={"file": (io.BytesIO(b"not-a-real-png"), "fake.png"), "message_type": "file"},
                content_type="multipart/form-data",
            )
            self.assertEqual(bad_png.status_code, 415)

            # Spoofed PDF signature rejected (415)
            bad_pdf = self.http_client.post(
                f"/api/conversations/{conv_id}/attachments",
                headers=headers,
                data={"file": (io.BytesIO(b"<html>xss</html>"), "evil.pdf"), "message_type": "file"},
                content_type="multipart/form-data",
            )
            self.assertEqual(bad_pdf.status_code, 415)

            # Valid PNG accepted (201)
            good_png = self.http_client.post(
                f"/api/conversations/{conv_id}/attachments",
                headers=headers,
                data={"file": (io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16), "photo.png"), "message_type": "file"},
                content_type="multipart/form-data",
            )
            self.assertEqual(good_png.status_code, 201)


if __name__ == "__main__":
    unittest.main()
