import base64
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from services.backup_service import (  # noqa: E402
    BackupIntegrityError,
    BackupRestoreError,
    _validate_isolated_test_db_name,
    decrypt_backup_file,
    encrypt_backup_file,
    load_backup_key_ring,
    restore_encrypted_backup_to_isolated_db,
    verify_encrypted_backup,
)
from services.key_manager import InvalidKeyError, MissingKeyError, UnknownKeyVersionError  # noqa: E402


def _b64_key(length=32):
    return base64.b64encode(os.urandom(length)).decode("ascii")


class EncryptedBackupServiceTestCase(unittest.TestCase):
    def setUp(self):
        self.key_v1 = _b64_key(32)
        self.key_v2 = _b64_key(32)
        self.wrong_key = _b64_key(32)
        self.ring_v1 = load_backup_key_ring({"bk-v1": self.key_v1}, "bk-v1")
        self.ring_multi = load_backup_key_ring(
            {"bk-v1": self.key_v1, "bk-v2": self.key_v2},
            "bk-v2",
        )
        self.ring_wrong = load_backup_key_ring({"bk-v1": self.wrong_key}, "bk-v1")

    def test_missing_invalid_keys_and_external_key_file_loading(self):
        with self.assertRaises(MissingKeyError):
            load_backup_key_ring(keys_json_or_dict="", active_version="")

        with self.assertRaises(InvalidKeyError):
            load_backup_key_ring({"bk-v1": _b64_key(16)}, "bk-v1")

        with tempfile.TemporaryDirectory() as tmp_dir:
            key_file = os.path.join(tmp_dir, "backup_keys.json")
            with open(key_file, "w", encoding="utf-8") as kf:
                json.dump({"active_version": "bk-v1", "keys": {"bk-v1": self.key_v1}}, kf)

            loaded = load_backup_key_ring(key_file_path=key_file)
            self.assertEqual(loaded.active_version, "bk-v1")

    def test_multichunk_encrypt_decrypt_rotation_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            src = os.path.join(tmp_dir, "sample.dump")
            enc = os.path.join(tmp_dir, "sample.dump.enc")
            dec = os.path.join(tmp_dir, "sample.restored.dump")

            payload = os.urandom(1024 * 6 + 321)
            with open(src, "wb") as f:
                f.write(payload)

            meta = encrypt_backup_file(src, enc, self.ring_v1, chunk_size=1024)
            self.assertEqual(meta["encryption_key_version"], "bk-v1")

            # Prevent accidental overwrite
            with self.assertRaises(FileExistsError):
                encrypt_backup_file(src, enc, self.ring_v1, chunk_size=1024)

            # Decrypt using rotated multi-version keyring retaining bk-v1
            dec_meta = decrypt_backup_file(enc, dec, self.ring_multi)
            self.assertEqual(dec_meta["encryption_key_version"], "bk-v1")
            with open(dec, "rb") as f:
                self.assertEqual(f.read(), payload)

    def test_wrong_key_corrupted_truncated_and_manifest_tampering_rejected(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            src = os.path.join(tmp_dir, "source.dump")
            enc = os.path.join(tmp_dir, "backup.dump.enc")
            manifest_path = os.path.join(tmp_dir, "backup.manifest.json")

            with open(src, "wb") as f:
                f.write(b"PGDMP_SIMULATED_ARCHIVE_DATA_" * 200)

            enc_meta = encrypt_backup_file(src, enc, self.ring_v1, chunk_size=1024)
            manifest = {
                "backup_filename": "backup.dump.enc",
                "alembic_revision": "e1f9b3c4a702",
                "created_at": "2026-12-15T23:15:00+00:00",
                "backup_size_bytes": enc_meta["backup_size_bytes"],
                "sha256": enc_meta["sha256"],
                "encryption_key_version": "bk-v1",
            }
            with open(manifest_path, "w", encoding="utf-8") as mf:
                json.dump(manifest, mf)

            # 1. Wrong key fails authentication
            with self.assertRaises(BackupIntegrityError):
                decrypt_backup_file(enc, os.path.join(tmp_dir, "out1.dump"), self.ring_wrong)

            # 2. Unknown key version fails cleanly
            ring_other_ver = load_backup_key_ring({"bk-v2": self.key_v2}, "bk-v2")
            with self.assertRaises(UnknownKeyVersionError):
                decrypt_backup_file(enc, os.path.join(tmp_dir, "out2.dump"), ring_other_ver)

            # 3. Manifest SHA-256 tamper detection
            tampered_manifest = dict(manifest, sha256="0" * 64)
            bad_manifest_path = os.path.join(tmp_dir, "bad.manifest.json")
            with open(bad_manifest_path, "w", encoding="utf-8") as mf:
                json.dump(tampered_manifest, mf)
            with self.assertRaises(BackupIntegrityError):
                verify_encrypted_backup(enc, bad_manifest_path, self.ring_v1, pg_restore_path=__file__)

            # 4. Corrupted ciphertext byte fails GCM tag
            with open(enc, "rb") as ef:
                enc_bytes = bytearray(ef.read())
            corrupt_path = os.path.join(tmp_dir, "corrupt.dump.enc")
            corrupt_bytes = bytearray(enc_bytes)
            corrupt_bytes[-5] ^= 0xFF
            with open(corrupt_path, "wb") as f:
                f.write(corrupt_bytes)
            with self.assertRaises(BackupIntegrityError):
                decrypt_backup_file(corrupt_path, os.path.join(tmp_dir, "out3.dump"), self.ring_v1)

            # 5. Truncated backup missing EOF fails
            trunc_path = os.path.join(tmp_dir, "trunc.dump.enc")
            with open(trunc_path, "wb") as f:
                f.write(enc_bytes[: len(enc_bytes) // 2])
            with self.assertRaises(BackupIntegrityError):
                decrypt_backup_file(trunc_path, os.path.join(tmp_dir, "out4.dump"), self.ring_v1)

            # 6. Appended trailing junk rejected
            append_path = os.path.join(tmp_dir, "append.dump.enc")
            with open(append_path, "wb") as f:
                f.write(enc_bytes + b"EXTRA_BYTES")
            with self.assertRaises(BackupIntegrityError):
                decrypt_backup_file(append_path, os.path.join(tmp_dir, "out5.dump"), self.ring_v1)

    def test_protected_live_db_guard_and_incomplete_restore_cleanup(self):
        for bad_name in ("vaynora_db", "postgres", "template0", "template1", "drop;table"):
            with self.assertRaises(BackupRestoreError):
                _validate_isolated_test_db_name(bad_name, "vaynora_db")

        with tempfile.TemporaryDirectory() as tmp_dir:
            src = os.path.join(tmp_dir, "fake.dump")
            enc = os.path.join(tmp_dir, "fake.dump.enc")
            manifest_path = os.path.join(tmp_dir, "fake.manifest.json")
            with open(src, "wb") as f:
                f.write(b"PGDMP_HEADER_DATA")
            enc_meta = encrypt_backup_file(src, enc, self.ring_v1, chunk_size=1024)
            with open(manifest_path, "w", encoding="utf-8") as mf:
                json.dump({
                    "backup_filename": "fake.dump.enc",
                    "alembic_revision": "e1f9b3c4a702",
                    "created_at": "2026-12-15T23:15:00+00:00",
                    "backup_size_bytes": enc_meta["backup_size_bytes"],
                    "sha256": enc_meta["sha256"],
                    "encryption_key_version": "bk-v1",
                }, mf)

            # Simulate verify ok, CREATE DATABASE succeeds, then pg_restore fails mid-restore
            executed_sql = []
            mock_cursor = MagicMock()
            mock_cursor.execute.side_effect = lambda sql, *a, **kw: executed_sql.append(sql)
            mock_conn = MagicMock()
            mock_conn.__enter__.return_value = mock_conn
            mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

            def fake_subprocess(cmd, *args, **kwargs):
                res = MagicMock()
                if "--list" in cmd:
                    res.returncode = 0
                    res.stdout = "; TOC\n123; 0 0 TABLE public users\n"
                    res.stderr = ""
                else:
                    res.returncode = 1
                    res.stderr = "pg_restore: [archiver] input file appears to be truncated"
                return res

            with (
                patch("services.backup_service.psycopg.connect", return_value=mock_conn),
                patch("services.backup_service.subprocess.run", side_effect=fake_subprocess),
                patch("services.backup_service.resolve_pg_binary", return_value=__file__),
            ):
                with self.assertRaises(BackupRestoreError):
                    restore_encrypted_backup_to_isolated_db(
                        enc,
                        manifest_path,
                        "postgresql+psycopg://postgres:pw@localhost:5432/vaynora_db",
                        self.ring_v1,
                        isolated_db_name="vaynora_restore_test_fail",
                    )

            self.assertTrue(any("CREATE DATABASE" in s for s in executed_sql))
            self.assertTrue(any("DROP DATABASE IF EXISTS" in s for s in executed_sql))


if __name__ == "__main__":
    unittest.main()
