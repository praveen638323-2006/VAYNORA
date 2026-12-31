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
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class MessageInteractionsTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "interaction-test-secret-key-at-least-32-ch",
            "JWT_SECRET_KEY": "interaction-test-jwt-secret-at-least-32-c",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(self, name, email):
        self.client.post("/api/auth/register", json={
            "full_name": name,
            "email": email,
            "password": "Password123!",
        })
        res = self.client.post("/api/auth/login", json={
            "email": email,
            "password": "Password123!",
        })
        data = res.get_json()
        return data["access_token"], data["user"]

    def test_pin_unpin_save_unsave_and_translate_endpoints(self):
        tok_a, _user_a = self._register_and_login("Alice", "alice.int@vaynora.test")
        tok_b, user_b = self._register_and_login("Bob", "bob.int@vaynora.test")
        headers_a = {"Authorization": f"Bearer {tok_a}"}
        headers_b = {"Authorization": f"Bearer {tok_b}"}

        conv_res = self.client.post(
            "/api/conversations/personal",
            json={"receiver_id": user_b["id"]},
            headers=headers_a,
        )
        self.assertEqual(conv_res.status_code, 201)
        conv_id = conv_res.get_json()["conversation_id"]

        msg_res = self.client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": "Hello friend"},
            headers=headers_a,
        )
        self.assertEqual(msg_res.status_code, 201)
        msg_id = msg_res.get_json()["data"]["id"]

        # Pin & Unpin
        pin_res = self.client.put(
            f"/api/conversations/{conv_id}/messages/{msg_id}/pin",
            headers=headers_b,
        )
        self.assertEqual(pin_res.status_code, 200)
        self.assertTrue(pin_res.get_json()["data"]["is_pinned"])

        unpin_res = self.client.delete(
            f"/api/conversations/{conv_id}/messages/{msg_id}/pin",
            headers=headers_b,
        )
        self.assertEqual(unpin_res.status_code, 200)
        self.assertFalse(unpin_res.get_json()["data"]["is_pinned"])

        # Save, List Saved, Unsave
        save_res = self.client.post(
            f"/api/conversations/{conv_id}/messages/{msg_id}/save",
            headers=headers_a,
        )
        self.assertEqual(save_res.status_code, 201)
        self.assertTrue(save_res.get_json()["saved"])

        saved_list = self.client.get("/api/conversations/saved", headers=headers_a)
        self.assertEqual(saved_list.status_code, 200)
        self.assertEqual(saved_list.get_json()["total"], 1)
        self.assertEqual(saved_list.get_json()["saved_messages"][0]["message"]["content"], "Hello friend")

        unsave_res = self.client.delete(
            f"/api/conversations/{conv_id}/messages/{msg_id}/save",
            headers=headers_a,
        )
        self.assertEqual(unsave_res.status_code, 200)
        self.assertFalse(unsave_res.get_json()["saved"])

        saved_empty = self.client.get("/api/conversations/saved", headers=headers_a)
        self.assertEqual(saved_empty.get_json()["total"], 0)

        # Translate: invalid language rejected (400)
        bad_lang = self.client.post(
            f"/api/conversations/{conv_id}/messages/{msg_id}/translate",
            json={"target_lang": "xx"},
            headers=headers_a,
        )
        self.assertEqual(bad_lang.status_code, 400)

        # Translate: mocked provider success for all 5 supported languages
        for code, expected_name in (
            ("en", "English"),
            ("hi", "Hindi"),
            ("ta", "Tamil"),
            ("te", "Telugu"),
            ("ml", "Malayalam"),
        ):
            with patch(
                "routes.conversations._call_translation_provider",
                return_value=(f"translated-{code}", "mock_test_provider"),
            ):
                tr_res = self.client.post(
                    f"/api/conversations/{conv_id}/messages/{msg_id}/translate",
                    json={"target_lang": code},
                    headers=headers_a,
                )
                self.assertEqual(tr_res.status_code, 200)
                data = tr_res.get_json()["data"]
                self.assertEqual(data["target_lang"], code)
                self.assertEqual(data["target_language_name"], expected_name)
                self.assertEqual(data["original_text"], "Hello friend")
                self.assertEqual(data["translated_text"], f"translated-{code}")

        # Translate: provider failure returns honest 503 (never fake text)
        with patch(
            "routes.conversations._call_translation_provider",
            side_effect=TimeoutError("offline"),
        ):
            fail_res = self.client.post(
                f"/api/conversations/{conv_id}/messages/{msg_id}/translate",
                json={"target_lang": "ta"},
                headers=headers_a,
            )
            self.assertEqual(fail_res.status_code, 503)
            self.assertFalse(fail_res.get_json()["success"])


if __name__ == "__main__":
    unittest.main()
