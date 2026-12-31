from sqlalchemy import func

from extensions import db
from models import Message
from services.encryption_service import (
    DecryptionError,
    EncryptionError,
    decrypt_message,
    encrypt_message,
    validate_encrypted_payload,
)
from services.key_manager import KeyManagementError, get_active_key_ring

DEFAULT_BATCH_SIZE = 100
MAX_BATCH_SIZE = 5000


def _normalize_batch_size(batch_size):
    if isinstance(batch_size, bool) or not isinstance(batch_size, int) or batch_size < 1:
        raise ValueError("batch_size must be a positive integer.")
    return min(batch_size, MAX_BATCH_SIZE)


def is_message_encrypted(message):
    """Return True if a Message row holds a complete encrypted payload."""
    return (
        getattr(message, "encryption_status", None) == "encrypted"
        and bool(getattr(message, "content_ciphertext", None))
        and bool(getattr(message, "content_nonce", None))
        and bool(getattr(message, "encryption_key_version", None))
    )


def is_message_plaintext_eligible(message):
    """Return True if a Message row is plaintext and eligible for backfill encryption."""
    return (
        getattr(message, "encryption_status", "plaintext") == "plaintext"
        and getattr(message, "content_ciphertext", None) is None
        and getattr(message, "content_nonce", None) is None
        and isinstance(getattr(message, "content", None), str)
    )


def get_encryption_progress_summary():
    """Return non-sensitive aggregate counts of plaintext vs encrypted messages."""
    total_messages = int(db.session.query(func.count(Message.id)).scalar() or 0)
    encrypted_messages = int(
        db.session.query(func.count(Message.id))
        .filter(
            Message.encryption_status == "encrypted",
            Message.content_ciphertext.is_not(None),
            Message.content_nonce.is_not(None),
            Message.encryption_key_version.is_not(None),
        )
        .scalar()
        or 0
    )
    plaintext_eligible = int(
        db.session.query(func.count(Message.id))
        .filter(
            Message.encryption_status == "plaintext",
            Message.content_ciphertext.is_(None),
            Message.content_nonce.is_(None),
        )
        .scalar()
        or 0
    )
    inconsistent_records = max(0, total_messages - encrypted_messages - plaintext_eligible)
    return {
        "total_messages": total_messages,
        "plaintext_messages": plaintext_eligible,
        "already_encrypted_messages": encrypted_messages,
        "eligible_records": plaintext_eligible,
        "inconsistent_records": inconsistent_records,
    }


def dry_run_message_migration(batch_size=DEFAULT_BATCH_SIZE, key_ring=None):
    """
    Scan messages in keyset batches without mutating database state.
    Validates encryption key availability and reports expected migration impact.
    """
    size = _normalize_batch_size(batch_size)
    ring = key_ring if key_ring is not None else get_active_key_ring()
    active_key_version = ring.active_version

    total_scanned = 0
    plaintext_count = 0
    already_encrypted_count = 0
    eligible_count = 0
    failed_ids = []
    batches_scanned = 0
    last_id = 0

    while True:
        batch = (
            Message.query
            .filter(Message.id > last_id)
            .order_by(Message.id.asc())
            .limit(size)
            .all()
        )
        if not batch:
            break

        batches_scanned += 1
        for msg in batch:
            total_scanned += 1
            last_id = msg.id

            if is_message_encrypted(msg):
                already_encrypted_count += 1
            elif is_message_plaintext_eligible(msg):
                plaintext_count += 1
                eligible_count += 1
            else:
                failed_ids.append(msg.id)

    return {
        "dry_run": True,
        "active_key_version": active_key_version,
        "batch_size": size,
        "batches_scanned": batches_scanned,
        "total_messages": total_scanned,
        "plaintext_messages": plaintext_count,
        "already_encrypted_messages": already_encrypted_count,
        "eligible_records": eligible_count,
        "failed_records": len(failed_ids),
        "failed_ids": failed_ids,
        "expected_changes": (
            f"Encrypt {eligible_count} plaintext message(s) using AES-256-GCM key version '{active_key_version}' "
            f"while preserving all message IDs, metadata, and original content column."
        ),
    }


def backfill_plaintext_messages(
    batch_size=DEFAULT_BATCH_SIZE,
    key_ring=None,
    dry_run=False,
    max_batches=None,
    verify_roundtrip=True,
    on_batch_committed=None,
):
    """
    Resumably encrypt eligible plaintext messages in batches inside transactions.
    Never loads the full messages table, never logs plaintext, and prevents double encryption.
    """
    if dry_run:
        return dry_run_message_migration(batch_size=batch_size, key_ring=key_ring)

    size = _normalize_batch_size(batch_size)
    ring = key_ring if key_ring is not None else get_active_key_ring()
    active_key_version = ring.active_version

    before_summary = get_encryption_progress_summary()
    migrated_count = 0
    verified_count = 0
    batches_processed = 0
    failed_ids = []
    last_id = 0

    while True:
        if max_batches is not None and batches_processed >= max_batches:
            break

        batch = (
            Message.query
            .filter(
                Message.id > last_id,
                Message.encryption_status == "plaintext",
            )
            .order_by(Message.id.asc())
            .limit(size)
            .all()
        )
        if not batch:
            break

        last_id = batch[-1].id
        batch_encrypted_ids = []
        batch_failed_ids = []

        try:
            for msg in batch:
                # Double-encryption & integrity protection
                if is_message_encrypted(msg):
                    continue
                if not is_message_plaintext_eligible(msg):
                    batch_failed_ids.append(msg.id)
                    continue

                encrypted = encrypt_message(
                    msg.content,
                    conversation_id=msg.conversation_id,
                    sender_id=msg.sender_id,
                    key_version=active_key_version,
                    key_ring=ring,
                )

                if verify_roundtrip:
                    decrypted = decrypt_message(
                        encrypted["ciphertext"],
                        encrypted["nonce"],
                        encrypted["key_version"],
                        conversation_id=msg.conversation_id,
                        sender_id=msg.sender_id,
                        key_ring=ring,
                    )
                    if decrypted != msg.content:
                        raise EncryptionError(
                            f"Round-trip verification mismatch for message id={msg.id}."
                        )

                msg.content_ciphertext = encrypted["ciphertext"]
                msg.content_nonce = encrypted["nonce"]
                msg.encryption_key_version = encrypted["key_version"]
                msg.encryption_status = "encrypted"
                batch_encrypted_ids.append(msg.id)

            if batch_failed_ids:
                failed_ids.extend(batch_failed_ids)

            if batch_encrypted_ids:
                db.session.commit()
                migrated_count += len(batch_encrypted_ids)
                if verify_roundtrip:
                    verified_count += len(batch_encrypted_ids)
                batches_processed += 1
                if callable(on_batch_committed):
                    on_batch_committed(batches_processed, list(batch_encrypted_ids))
            else:
                db.session.rollback()
                batches_processed += 1

        except (EncryptionError, KeyManagementError, Exception):
            db.session.rollback()
            failed_ids.extend(msg.id for msg in batch if msg.id not in failed_ids)
            break

    after_summary = get_encryption_progress_summary()
    return {
        "dry_run": False,
        "active_key_version": active_key_version,
        "batch_size": size,
        "batches_processed": batches_processed,
        "migrated_records": migrated_count,
        "verified_records": verified_count,
        "failed_records": len(failed_ids),
        "failed_ids": failed_ids,
        "before": before_summary,
        "after": after_summary,
        "interrupted": bool(
            (max_batches is not None and after_summary["eligible_records"] > 0)
            or failed_ids
        ),
    }


def verify_encrypted_messages(
    batch_size=DEFAULT_BATCH_SIZE,
    key_ring=None,
    compare_plaintext=True,
):
    """
    Verification-only keyset scan over encrypted records.
    Validates format, GCM authentication tags, AAD binding, and optional plaintext parity.
    """
    size = _normalize_batch_size(batch_size)
    ring = key_ring if key_ring is not None else get_active_key_ring()

    total_checked = 0
    verified_count = 0
    plaintext_unmigrated_count = 0
    failed_ids = []
    last_id = 0

    while True:
        batch = (
            Message.query
            .filter(Message.id > last_id)
            .order_by(Message.id.asc())
            .limit(size)
            .all()
        )
        if not batch:
            break

        for msg in batch:
            total_checked += 1
            last_id = msg.id

            if getattr(msg, "encryption_status", "plaintext") == "plaintext":
                plaintext_unmigrated_count += 1
                continue

            if not is_message_encrypted(msg):
                failed_ids.append(msg.id)
                continue

            try:
                validate_encrypted_payload(
                    msg.content_ciphertext,
                    msg.content_nonce,
                    msg.encryption_key_version,
                )
                decrypted = decrypt_message(
                    msg.content_ciphertext,
                    msg.content_nonce,
                    msg.encryption_key_version,
                    conversation_id=msg.conversation_id,
                    sender_id=msg.sender_id,
                    key_ring=ring,
                )
                if compare_plaintext and isinstance(msg.content, str):
                    if decrypted != msg.content:
                        failed_ids.append(msg.id)
                        continue
                verified_count += 1
            except (DecryptionError, EncryptionError, KeyManagementError):
                failed_ids.append(msg.id)

    summary = get_encryption_progress_summary()
    return {
        "verification_only": True,
        "total_messages_scanned": total_checked,
        "verified_encrypted_messages": verified_count,
        "plaintext_unmigrated_messages": plaintext_unmigrated_count,
        "failed_records": len(failed_ids),
        "failed_ids": failed_ids,
        "record_count_consistent": total_checked == summary["total_messages"],
        "all_verified": len(failed_ids) == 0 and total_checked == summary["total_messages"],
    }
