import io
import os
import sys
import unittest
from unittest.mock import MagicMock, patch

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from config import Config  # noqa: E402
from services.attachment_storage import (  # noqa: E402
    AttachmentSecurityError,
    S3CompatibleAttachmentStorage,
)


class S3StorageAdapterTestCase(unittest.TestCase):
    def _make_mock_boto(self):
        fake_client = MagicMock()
        fake_boto = MagicMock()
        fake_boto.client.return_value = fake_client
        return fake_boto, fake_client

    def test_put_get_exists_delete_and_no_acl_header(self):
        fake_boto, fake_client = self._make_mock_boto()
        fake_client.get_object.return_value = {"Body": io.BytesIO(b"secret-bytes")}
        fake_client.list_objects_v2.return_value = {
            "Contents": [
                {"Key": "avatars/user_1_bbb.png", "LastModified": "2026-12-31T02:00:00Z"},
                {"Key": "avatars/user_1_aaa.png", "LastModified": "2026-12-31T01:00:00Z"},
            ]
        }

        with patch.dict(sys.modules, {"boto3": fake_boto}):
            storage = S3CompatibleAttachmentStorage(
                bucket="test-bucket",
                endpoint_url="https://example.r2.cloudflarestorage.com",
                region="auto",
                key_prefix="avatars",
                allow_named_objects=True,
            )
            storage.put_bytes("user_1_bbb.png", b"secret-bytes", content_type="image/png")
            call_kwargs = fake_client.put_object.call_args.kwargs
            self.assertEqual(call_kwargs["Bucket"], "test-bucket")
            self.assertEqual(call_kwargs["Key"], "avatars/user_1_bbb.png")
            self.assertNotIn("ACL", call_kwargs, "Must not send ACL header for R2/modern S3")

            data = storage.get_bytes("user_1_bbb.png")
            self.assertEqual(data, b"secret-bytes")
            self.assertTrue(storage.exists("user_1_bbb.png"))
            self.assertEqual(storage.list_prefix("user_1_"), ["user_1_bbb.png", "user_1_aaa.png"])
            storage.delete("user_1_bbb.png")
            fake_client.delete_object.assert_called_once_with(
                Bucket="test-bucket", Key="avatars/user_1_bbb.png"
            )

    def test_prefix_isolation_and_path_traversal_rejection(self):
        fake_boto, _fake_client = self._make_mock_boto()
        with patch.dict(sys.modules, {"boto3": fake_boto}):
            att = S3CompatibleAttachmentStorage(bucket="b", key_prefix="attachments")
            mom = S3CompatibleAttachmentStorage(bucket="b", key_prefix="moments")
            bg = S3CompatibleAttachmentStorage(bucket="b", key_prefix="backgrounds", allow_named_objects=True)

            valid_uuid = "a" * 32 + ".png"
            self.assertEqual(att._object_key(valid_uuid), f"attachments/{valid_uuid}")
            self.assertEqual(mom._object_key(valid_uuid), f"moments/{valid_uuid}")
            self.assertEqual(bg._object_key("u1_c4_abc123.png"), "backgrounds/u1_c4_abc123.png")

            with self.assertRaises(AttachmentSecurityError):
                att._object_key("../secret.png")
            with self.assertRaises(AttachmentSecurityError):
                S3CompatibleAttachmentStorage(bucket="b", key_prefix="invalid_prefix")

    def test_no_such_key_returns_none_and_other_errors_raise(self):
        fake_boto, fake_client = self._make_mock_boto()

        class NoSuchKey(Exception):
            pass

        fake_client.get_object.side_effect = NoSuchKey("missing")
        with patch.dict(sys.modules, {"boto3": fake_boto}):
            s = S3CompatibleAttachmentStorage(bucket="b", key_prefix="attachments")
            self.assertIsNone(s.get_bytes("a" * 32 + ".png"))

            fake_client.get_object.side_effect = RuntimeError("network boom")
            with self.assertRaises(AttachmentSecurityError):
                s.get_bytes("a" * 32 + ".png")

    def test_production_rejects_local_storage_backend(self):
        cfg = {
            "IS_PRODUCTION": True,
            "DEBUG": False,
            "SECRET_KEY": "a" * 40,
            "JWT_SECRET_KEY": "b" * 40,
            "SQLALCHEMY_DATABASE_URI": "postgresql+psycopg://u:p@host:5432/db",
            "STORAGE_BACKEND": "local",
        }
        with self.assertRaises(RuntimeError) as ctx:
            Config.validate_production(cfg)
        self.assertIn("STORAGE_BACKEND=local", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
