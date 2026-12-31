import base64
from datetime import datetime, timedelta, timezone
import json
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
from models import Conversation, ConversationMember, Message, MessageReceipt, User  # noqa: E402
from services.encryption_service import decrypt_message, encrypt_message  # noqa: E402
from services.key_manager import MissingKeyError, build_key_ring_from_dict  # noqa: E402
from services.message_migration_service import (  # noqa: E402
    backfill_plaintext_messages,
    dry_run_message_migration,
    get_encryption_progress_summary,
    verify_encrypted_messages,
)


def _gen_key_b64():
    return base64.b64encode(os.urandom(32)).decode("ascii")


class MessageMigrationServiceTestCase(unittest.TestCase):
    def setUp(self):
        self.key_v1 = _gen_key_b64()
        self.key_v2 = _gen_key_b64()
        self.wrong_key = _gen_key_b64()
        self.ring_v1 = build_key_ring_from_dict({"v1": self.key_v1}, "v1")
        self.ring_multi = build_key_ring_from_dict({"v1": self.key_v1, "v2": self.key_v2}, "v2")
        self.ring_wrong = build_key_ring_from_dict({"v1": self.wrong_key, "v2": self.wrong_key}, "v2")

        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "KEY_PROVIDER": "env",
            "MESSAGE_ACTIVE_KEY_VERSION": "",
            "MESSAGE_ENCRYPTION_KEYS": "",
            "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
            "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-chars-long",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
        })
        self.client = self.app.test_client()

        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _seed_conversation_and_users(self):
        alice = User(full_name="Alice", email="alice@mig.test")
        alice.set_password("Password123!")
        bob = User(full_name="Bob", email="bob@mig.test")
        bob.set_password("Password123!")
        db.session.add_all([alice, bob])
        db.session.flush()

        conv = Conversation(conversation_type="personal", created_by=alice.id)
        db.session.add(conv)
        db.session.flush()

        db.session.add_all([
            ConversationMember(conversation_id=conv.id, user_id=alice.id, role="member"),
            ConversationMember(conversation_id=conv.id, user_id=bob.id, role="member"),
        ])
        db.session.commit()
        return alice, bob, conv

    def _seed_plaintext_messages(self, conv_id, sender_id, contents, start_id=None):
        base_time = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)
        rows = []
        for idx, text in enumerate(contents):
            msg = Message(
                id=(start_id + idx) if start_id is not None else None,
                conversation_id=conv_id,
                sender_id=sender_id,
                content=text,
                message_type="text",
                client_message_id=f"seed-cid-{idx}-{os.urandom(3).hex()}",
                created_at=base_time + timedelta(minutes=idx),
                updated_at=(base_time + timedelta(minutes=idx, seconds=30)) if idx == 0 else None,
                encryption_status="plaintext",
            )
            db.session.add(msg)
            rows.append(msg)
        db.session.commit()
        return rows

    def test_empty_database_dry_run_backfill_and_verify(self):
        with self.app.app_context():
            dry = dry_run_message_migration(batch_size=10, key_ring=self.ring_v1)
            self.assertEqual(dry["total_messages"], 0)
            self.assertEqual(dry["eligible_records"], 0)
            self.assertEqual(dry["failed_records"], 0)

            res = backfill_plaintext_messages(batch_size=10, key_ring=self.ring_v1)
            self.assertEqual(res["migrated_records"], 0)
            self.assertEqual(res["failed_records"], 0)

            ver = verify_encrypted_messages(batch_size=10, key_ring=self.ring_v1)
            self.assertTrue(ver["all_verified"])
            self.assertEqual(ver["total_messages_scanned"], 0)

    def test_plaintext_detection_unicode_tamil_emojis_and_metadata_preservation(self):
        with self.app.app_context():
            alice, bob, conv = self._seed_conversation_and_users()
            samples = [
                "English message one",
                "வணக்கம் VAYNORA! தமிழ் செய்தி சோதனை.",
                "Launch ready 🔐🚀✨🇮🇳",
                "Line 1\nLine 2: தமிழ்\n\tLine 3 ✅",
            ]
            seeded = self._seed_plaintext_messages(conv.id, alice.id, samples, start_id=101)
            snapshot = [
                (m.id, m.conversation_id, m.sender_id, m.created_at, m.updated_at, m.client_message_id, m.content)
                for m in seeded
            ]

            # Attach delivery/read receipt to ensure relationships remain intact
            db.session.add(
                MessageReceipt(
                    message_id=seeded[0].id,
                    user_id=bob.id,
                    delivered_at=datetime.now(timezone.utc),
                    read_at=datetime.now(timezone.utc),
                )
            )
            db.session.commit()

            # Dry run detects all 4 plaintext records without modifying DB
            dry = dry_run_message_migration(batch_size=2, key_ring=self.ring_v1)
            self.assertEqual(dry["total_messages"], 4)
            self.assertEqual(dry["plaintext_messages"], 4)
            self.assertEqual(dry["already_encrypted_messages"], 0)
            self.assertEqual(dry["eligible_records"], 4)
            self.assertEqual(dry["batches_scanned"], 2)

            prog_before = get_encryption_progress_summary()
            self.assertEqual(prog_before["already_encrypted_messages"], 0)

            # Execute backfill in batches of 2
            res = backfill_plaintext_messages(batch_size=2, key_ring=self.ring_v1)
            self.assertEqual(res["migrated_records"], 4)
            self.assertEqual(res["verified_records"], 4)
            self.assertEqual(res["failed_records"], 0)
            self.assertEqual(res["batches_processed"], 2)

            # Verify every row decrypts accurately & preserves metadata and receipts
            ver = verify_encrypted_messages(batch_size=2, key_ring=self.ring_v1, compare_plaintext=True)
            self.assertTrue(ver["all_verified"])
            self.assertEqual(ver["verified_encrypted_messages"], 4)
            self.assertEqual(ver["plaintext_unmigrated_messages"], 0)

            rows_after = Message.query.order_by(Message.id.asc()).all()
            self.assertEqual(len(rows_after), 4)
            for idx, m in enumerate(rows_after):
                orig = snapshot[idx]
                self.assertEqual(m.id, orig[0])
                self.assertEqual(m.conversation_id, orig[1])
                self.assertEqual(m.sender_id, orig[2])
                self.assertEqual(m.created_at, orig[3])
                self.assertEqual(m.updated_at, orig[4])
                self.assertEqual(m.client_message_id, orig[5])
                self.assertEqual(m.content, orig[6])  # Legacy content preserved for M3 compatibility
                self.assertEqual(m.encryption_status, "encrypted")
                self.assertEqual(m.encryption_key_version, "v1")
                self.assertIsNotNone(m.content_ciphertext)
                self.assertIsNotNone(m.content_nonce)
                self.assertEqual(
                    decrypt_message(
                        m.content_ciphertext,
                        m.content_nonce,
                        m.encryption_key_version,
                        conversation_id=m.conversation_id,
                        sender_id=m.sender_id,
                        key_ring=self.ring_v1,
                    ),
                    orig[6],
                )

            self.assertEqual(MessageReceipt.query.filter_by(message_id=seeded[0].id).count(), 1)

            # Duplicate execution prevents double encryption (nonces & ciphertexts stay identical)
            cipher_snapshot = [(m.id, m.content_ciphertext, m.content_nonce) for m in rows_after]
            dup_res = backfill_plaintext_messages(batch_size=2, key_ring=self.ring_v1)
            self.assertEqual(dup_res["migrated_records"], 0)
            self.assertEqual(dup_res["after"]["already_encrypted_messages"], 4)
            rows_dup = Message.query.order_by(Message.id.asc()).all()
            self.assertEqual(
                [(m.id, m.content_ciphertext, m.content_nonce) for m in rows_dup],
                cipher_snapshot,
            )

    def test_interrupted_resumable_batch_migration_and_mixed_records(self):
        with self.app.app_context():
            alice, _bob, conv = self._seed_conversation_and_users()
            rows = self._seed_plaintext_messages(
                conv.id,
                alice.id,
                [f"Msg {i}" for i in range(1, 8)],
            )

            # Pre-encrypt the first 2 messages under v1 to test mixed plaintext + encrypted
            for m in rows[:2]:
                enc = encrypt_message(m.content, conv.id, alice.id, key_ring=self.ring_v1)
                m.content_ciphertext = enc["ciphertext"]
                m.content_nonce = enc["nonce"]
                m.encryption_key_version = enc["key_version"]
                m.encryption_status = "encrypted"
            db.session.commit()
            pre_encrypted_snapshot = [(m.id, m.content_ciphertext, m.content_nonce) for m in rows[:2]]

            # Dry run reports 5 eligible plaintext and 2 already encrypted
            dry = dry_run_message_migration(batch_size=2, key_ring=self.ring_multi)
            self.assertEqual(dry["total_messages"], 7)
            self.assertEqual(dry["already_encrypted_messages"], 2)
            self.assertEqual(dry["plaintext_messages"], 5)
            self.assertEqual(dry["eligible_records"], 5)

            # Interrupt after 2 batches of size 2 -> migrates 4 rows under v2, leaving 1 plaintext
            partial = backfill_plaintext_messages(batch_size=2, key_ring=self.ring_multi, max_batches=2)
            self.assertEqual(partial["migrated_records"], 4)
            self.assertTrue(partial["interrupted"])
            self.assertEqual(partial["after"]["eligible_records"], 1)
            self.assertEqual(partial["after"]["already_encrypted_messages"], 6)

            # Resume migration -> finishes remaining 1 plaintext record
            resumed = backfill_plaintext_messages(batch_size=2, key_ring=self.ring_multi)
            self.assertEqual(resumed["migrated_records"], 1)
            self.assertFalse(resumed["interrupted"])
            self.assertEqual(resumed["after"]["eligible_records"], 0)
            self.assertEqual(resumed["after"]["already_encrypted_messages"], 7)

            # Pre-encrypted v1 rows were never double-encrypted
            rows_after = Message.query.order_by(Message.id.asc()).all()
            self.assertEqual(
                [(m.id, m.content_ciphertext, m.content_nonce) for m in rows_after[:2]],
                pre_encrypted_snapshot,
            )
            self.assertEqual(rows_after[0].encryption_key_version, "v1")
            self.assertEqual(rows_after[6].encryption_key_version, "v2")

            ver = verify_encrypted_messages(batch_size=2, key_ring=self.ring_multi)
            self.assertTrue(ver["all_verified"])
            self.assertEqual(ver["verified_encrypted_messages"], 7)

    def test_transaction_rollback_missing_keys_wrong_key_and_tampered_ciphertext(self):
        with self.app.app_context():
            alice, _bob, conv = self._seed_conversation_and_users()
            rows = self._seed_plaintext_messages(
                conv.id,
                alice.id,
                ["B1-1", "B1-2", "B2-1", "B2-2"],
            )

            # Missing encryption keys fail safely without mutating DB
            with self.assertRaises(MissingKeyError):
                dry_run_message_migration(batch_size=2)
            with self.assertRaises(MissingKeyError):
                backfill_plaintext_messages(batch_size=2)
            self.assertEqual(get_encryption_progress_summary()["eligible_records"], 4)

            # Simulated failure inside batch 2 -> batch 1 stays committed, batch 2 rolls back cleanly
            real_encrypt = encrypt_message
            call_count = {"n": 0}

            def flaky_encrypt(*args, **kwargs):
                call_count["n"] += 1
                if call_count["n"] == 4:
                    raise RuntimeError("Injected batch 2 failure")
                return real_encrypt(*args, **kwargs)

            with patch("services.message_migration_service.encrypt_message", side_effect=flaky_encrypt):
                res = backfill_plaintext_messages(
                    batch_size=2,
                    key_ring=self.ring_v1,
                )

            self.assertEqual(res["migrated_records"], 2)
            self.assertEqual(res["failed_records"], 2)
            self.assertEqual(sorted(res["failed_ids"]), sorted([rows[2].id, rows[3].id]))
            self.assertEqual(res["after"]["already_encrypted_messages"], 2)
            self.assertEqual(res["after"]["eligible_records"], 2)

            # Batch 2 rows remain clean plaintext after rollback
            b2_rows = Message.query.filter(Message.id.in_([rows[2].id, rows[3].id])).all()
            for r in b2_rows:
                self.assertEqual(r.encryption_status, "plaintext")
                self.assertIsNone(r.content_ciphertext)

            # Complete migration for remaining rows
            finish = backfill_plaintext_messages(batch_size=2, key_ring=self.ring_v1)
            self.assertEqual(finish["migrated_records"], 2)

            # Wrong-key verification failure
            wrong_ver = verify_encrypted_messages(batch_size=2, key_ring=self.ring_wrong)
            self.assertFalse(wrong_ver["all_verified"])
            self.assertEqual(wrong_ver["failed_records"], 4)

            # Tampered ciphertext detected by verification mode
            target = db.session.get(Message, rows[0].id)
            raw_ct = bytearray(base64.b64decode(target.content_ciphertext))
            raw_ct[0] ^= 0xFF
            target.content_ciphertext = base64.b64encode(bytes(raw_ct)).decode("ascii")
            db.session.commit()

            tamper_ver = verify_encrypted_messages(batch_size=2, key_ring=self.ring_v1)
            self.assertFalse(tamper_ver["all_verified"])
            self.assertEqual(tamper_ver["failed_ids"], [rows[0].id])

    def test_existing_rest_read_api_remains_compatible_after_migration(self):
        self.app.config["MESSAGE_ACTIVE_KEY_VERSION"] = "v1"
        self.app.config["MESSAGE_ENCRYPTION_KEYS"] = json.dumps({"v1": self.key_v1})
        with self.app.app_context():
            alice, _bob, conv = self._seed_conversation_and_users()
            conv_id = conv.id
            self._seed_plaintext_messages(conv_id, alice.id, ["First", "Second", "Third"])
            backfill_plaintext_messages(batch_size=2, key_ring=self.ring_v1)

        login_res = self.client.post("/api/auth/login", json={
            "email": "bob@mig.test",
            "password": "Password123!",
        })
        self.assertEqual(login_res.status_code, 200)
        token = login_res.get_json()["access_token"]

        hist = self.client.get(
            f"/api/conversations/{conv_id}/messages",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(hist.status_code, 200)
        msgs = hist.get_json()["messages"]
        self.assertEqual([m["content"] for m in msgs], ["First", "Second", "Third"])


if __name__ == "__main__":
    unittest.main()
