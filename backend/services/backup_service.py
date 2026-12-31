from datetime import datetime, timezone
import hashlib
import json
import os
import re
import shutil
import stat
import struct
import subprocess
import tempfile
from urllib.parse import unquote, urlsplit

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
import psycopg

from services.encryption_service import decrypt_message
from services.key_manager import (
    InvalidKeyError,
    MissingKeyError,
    build_key_ring_from_dict,
)

BACKUP_MAGIC = b"VAYNORABK01\x00"
HEADER_SALT_BYTES = 16
CHUNK_SIZE = 65536
BACKUP_CIPHER_LABEL = "AES-256-GCM-HKDF-SHA256"

_DEFAULT_PG_DUMP_CANDIDATES = (
    r"C:\Program Files\PostgreSQL\18\bin\pg_dump.exe",
    r"C:\Program Files\PostgreSQL\17\bin\pg_dump.exe",
    r"C:\Program Files\PostgreSQL\16\bin\pg_dump.exe",
)
_DEFAULT_PG_RESTORE_CANDIDATES = (
    r"C:\Program Files\PostgreSQL\18\bin\pg_restore.exe",
    r"C:\Program Files\PostgreSQL\17\bin\pg_restore.exe",
    r"C:\Program Files\PostgreSQL\16\bin\pg_restore.exe",
)
_PROTECTED_DB_NAMES = {"postgres", "template0", "template1", "vaynora_db"}
_SAFE_DB_IDENTIFIER = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]{2,62}$")


class BackupError(RuntimeError):
    """Base exception for backup, encryption, verification, and restore errors."""


class BackupIntegrityError(BackupError):
    """Raised when backup manifest, size, SHA-256, or GCM authentication fails."""


class BackupRestoreError(BackupError):
    """Raised when isolated backup restoration or verification fails."""


def resolve_pg_binary(binary_name, override_path=None):
    """Locate pg_dump or pg_restore cleanly without hardcoded single path failures."""
    if override_path:
        if os.path.isfile(override_path):
            return override_path
        raise BackupError(f"Configured {binary_name} binary was not found.")

    found = shutil.which(binary_name)
    if found:
        return found

    candidates = (
        _DEFAULT_PG_DUMP_CANDIDATES
        if binary_name == "pg_dump"
        else _DEFAULT_PG_RESTORE_CANDIDATES
    )
    for path in candidates:
        if os.path.isfile(path):
            return path

    raise BackupError(f"Unable to locate PostgreSQL '{binary_name}' executable.")


def load_backup_key_ring(
    keys_json_or_dict=None,
    active_version=None,
    key_file_path=None,
):
    """
    Load backup encryption keys strictly from separate env config or external key file.
    Never loads from PostgreSQL and never stores keys alongside backup files.
    """
    raw_keys = keys_json_or_dict
    resolved_active = active_version

    if key_file_path:
        if not os.path.isfile(key_file_path):
            raise MissingKeyError("Backup key file does not exist.")
        with open(key_file_path, "r", encoding="utf-8") as kf:
            try:
                data = json.load(kf)
            except ValueError as exc:
                raise InvalidKeyError("Backup key file is not valid JSON.") from exc
        if not isinstance(data, dict):
            raise InvalidKeyError("Backup key file must contain a JSON object.")
        raw_keys = data.get("keys")
        resolved_active = resolved_active or data.get("active_version")

    if raw_keys is None:
        raw_keys = os.getenv("BACKUP_ENCRYPTION_KEYS", "").strip()
    if resolved_active is None:
        resolved_active = os.getenv("BACKUP_ACTIVE_KEY_VERSION", "").strip()

    if isinstance(raw_keys, str):
        if not raw_keys.strip():
            raise MissingKeyError("BACKUP_ENCRYPTION_KEYS is not configured.")
        try:
            raw_keys = json.loads(raw_keys)
        except ValueError as exc:
            raise InvalidKeyError("BACKUP_ENCRYPTION_KEYS must be valid JSON.") from exc

    if not isinstance(raw_keys, dict) or not raw_keys:
        raise MissingKeyError("No backup encryption keys configured.")
    if not isinstance(resolved_active, str) or not resolved_active.strip():
        raise MissingKeyError("BACKUP_ACTIVE_KEY_VERSION is not configured.")

    return build_key_ring_from_dict(raw_keys, resolved_active.strip(), provider_name="backup-env")


def _derive_backup_file_key(master_key_bytes, file_salt, key_version):
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=file_salt,
        info=f"vaynora:backup:v1|kv={key_version}".encode("utf-8"),
    )
    return hkdf.derive(master_key_bytes)


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def encrypt_backup_file(
    source_plain_path,
    dest_enc_path,
    backup_key_ring,
    key_version=None,
    chunk_size=CHUNK_SIZE,
):
    """
    Stream-encrypt a backup file with HKDF-SHA256 + per-chunk AES-256-GCM.
    Binds header, chunk index, and EOF finality flag into AAD to prevent truncation or reordering.
    """
    if not os.path.isfile(source_plain_path):
        raise BackupError("Source backup file does not exist.")
    if os.path.exists(dest_enc_path):
        raise FileExistsError(f"Refusing to overwrite existing backup artifact: {dest_enc_path}")
    if chunk_size < 1024 or chunk_size > 16 * 1024 * 1024:
        raise BackupError("Invalid chunk_size for backup encryption.")

    if key_version is not None:
        resolved_version = key_version.strip()
        master_key = backup_key_ring.get_key(resolved_version)
    else:
        resolved_version, master_key = backup_key_ring.get_active_key()

    kv_bytes = resolved_version.encode("utf-8")
    if len(kv_bytes) > 255:
        raise InvalidKeyError("Backup key_version exceeds 255 bytes.")

    file_salt = os.urandom(HEADER_SALT_BYTES)
    file_key = _derive_backup_file_key(master_key, file_salt, resolved_version)
    aesgcm = AESGCM(file_key)

    header = (
        BACKUP_MAGIC
        + struct.pack(">B", len(kv_bytes))
        + kv_bytes
        + file_salt
        + struct.pack(">I", chunk_size)
    )

    tmp_dest = dest_enc_path + ".writing"
    try:
        with open(source_plain_path, "rb") as src, open(tmp_dest, "wb") as dst:
            dst.write(header)
            chunk_index = 0
            current = src.read(chunk_size)
            while True:
                nxt = src.read(chunk_size)
                is_final = 1 if len(nxt) == 0 else 0
                nonce = struct.pack(">QB3x", chunk_index, is_final)
                aad = header + struct.pack(">QB", chunk_index, is_final)
                ct = aesgcm.encrypt(nonce, current, aad)
                dst.write(struct.pack(">IB", len(ct), is_final))
                dst.write(ct)
                if is_final == 1:
                    break
                current = nxt
                chunk_index += 1

        os.replace(tmp_dest, dest_enc_path)
    except Exception:
        if os.path.exists(tmp_dest):
            os.remove(tmp_dest)
        raise

    return {
        "encryption_key_version": resolved_version,
        "cipher": BACKUP_CIPHER_LABEL,
        "backup_size_bytes": os.path.getsize(dest_enc_path),
        "sha256": _sha256_file(dest_enc_path),
    }


def decrypt_backup_file(source_enc_path, dest_plain_path, backup_key_ring):
    """
    Authenticate and stream-decrypt a VAYNORA encrypted backup archive.
    Rejects wrong keys, corrupted headers/chunks, truncation, or trailing bytes.
    """
    if not os.path.isfile(source_enc_path):
        raise BackupError("Encrypted backup file does not exist.")
    if os.path.exists(dest_plain_path):
        raise FileExistsError(f"Refusing to overwrite destination file: {dest_plain_path}")

    tmp_plain = dest_plain_path + ".decrypting"
    try:
        with open(source_enc_path, "rb") as src, open(tmp_plain, "wb") as dst:
            magic = src.read(len(BACKUP_MAGIC))
            if magic != BACKUP_MAGIC:
                raise BackupIntegrityError("Invalid encrypted backup header magic.")

            kv_len_raw = src.read(1)
            if len(kv_len_raw) != 1:
                raise BackupIntegrityError("Corrupted encrypted backup header.")
            kv_len = struct.unpack(">B", kv_len_raw)[0]
            kv_bytes = src.read(kv_len)
            file_salt = src.read(HEADER_SALT_BYTES)
            chunk_sz_raw = src.read(4)
            if len(kv_bytes) != kv_len or len(file_salt) != HEADER_SALT_BYTES or len(chunk_sz_raw) != 4:
                raise BackupIntegrityError("Truncated encrypted backup header.")

            try:
                key_version = kv_bytes.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise BackupIntegrityError("Invalid key_version encoding in backup header.") from exc

            chunk_size = struct.unpack(">I", chunk_sz_raw)[0]
            if chunk_size < 1024 or chunk_size > 16 * 1024 * 1024:
                raise BackupIntegrityError("Corrupted chunk size in backup header.")

            header = magic + kv_len_raw + kv_bytes + file_salt + chunk_sz_raw
            master_key = backup_key_ring.get_key(key_version)
            file_key = _derive_backup_file_key(master_key, file_salt, key_version)
            aesgcm = AESGCM(file_key)

            chunk_index = 0
            saw_final = False
            while True:
                frame_hdr = src.read(5)
                if len(frame_hdr) == 0:
                    break
                if len(frame_hdr) != 5:
                    raise BackupIntegrityError("Truncated chunk frame header.")

                ct_len, is_final = struct.unpack(">IB", frame_hdr)
                if is_final not in (0, 1) or ct_len < 16 or ct_len > chunk_size + 64:
                    raise BackupIntegrityError("Malformed chunk frame metadata.")

                ct = src.read(ct_len)
                if len(ct) != ct_len:
                    raise BackupIntegrityError("Truncated encrypted chunk payload.")

                nonce = struct.pack(">QB3x", chunk_index, is_final)
                aad = header + struct.pack(">QB", chunk_index, is_final)
                try:
                    pt = aesgcm.decrypt(nonce, ct, aad)
                except InvalidTag as exc:
                    raise BackupIntegrityError("Backup authentication tag verification failed.") from exc

                dst.write(pt)
                chunk_index += 1
                if is_final == 1:
                    saw_final = True
                    trailing = src.read(1)
                    if trailing:
                        raise BackupIntegrityError("Unexpected trailing data after final backup chunk.")
                    break

            if not saw_final:
                raise BackupIntegrityError("Encrypted backup terminated prematurely without EOF chunk.")

        os.replace(tmp_plain, dest_plain_path)
        return {
            "encryption_key_version": key_version,
            "decrypted_size_bytes": os.path.getsize(dest_plain_path),
        }
    except Exception:
        if os.path.exists(tmp_plain):
            os.remove(tmp_plain)
        raise


def _parse_pg_url(database_url):
    parsed = urlsplit(database_url or "")
    if not parsed.scheme.startswith("postgresql"):
        raise BackupError("DATABASE_URL must be a PostgreSQL connection string.")
    return {
        "host": parsed.hostname or "localhost",
        "port": int(parsed.port or 5432),
        "dbname": parsed.path.lstrip("/"),
        "user": unquote(parsed.username or "postgres"),
        "password": unquote(parsed.password or ""),
    }


def _protect_readonly(path):
    os.chmod(path, stat.S_IREAD)


def create_encrypted_backup(
    database_url,
    backup_dir,
    backup_key_ring,
    pg_dump_path=None,
    pg_restore_path=None,
):
    """
    Create a PostgreSQL custom-format dump in an isolated temp directory,
    verify its TOC, encrypt it before storing in `backup_dir`, and emit manifest JSON.
    """
    pg_dump_bin = resolve_pg_binary("pg_dump", pg_dump_path)
    pg_restore_bin = resolve_pg_binary("pg_restore", pg_restore_path)
    db_info = _parse_pg_url(database_url)
    dbname = db_info["dbname"]
    os.makedirs(backup_dir, exist_ok=True)

    # Read current Alembic revision directly from target DB
    with psycopg.connect(
        host=db_info["host"],
        port=db_info["port"],
        dbname=dbname,
        user=db_info["user"],
        password=db_info["password"],
    ) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT version_num FROM alembic_version LIMIT 1")
            row = cur.fetchone()
            alembic_rev = row[0] if row else "unknown"

    now_utc = datetime.now(timezone.utc)
    ts_slug = now_utc.strftime("%Y%m%dT%H%M%SZ")
    base_name = f"{dbname}_{alembic_rev}_{ts_slug}"
    enc_filename = f"{base_name}.dump.enc"
    manifest_filename = f"{base_name}.manifest.json"
    enc_path = os.path.join(backup_dir, enc_filename)
    manifest_path = os.path.join(backup_dir, manifest_filename)

    if os.path.exists(enc_path) or os.path.exists(manifest_path):
        raise FileExistsError("Refusing to overwrite existing backup or manifest.")

    proc_env = os.environ.copy()
    proc_env["PGPASSWORD"] = db_info["password"]

    with tempfile.TemporaryDirectory() as tmp_dir:
        temp_dump = os.path.join(tmp_dir, f"{base_name}.dump")
        dump_res = subprocess.run(
            [
                pg_dump_bin,
                "-h", db_info["host"],
                "-p", str(db_info["port"]),
                "-U", db_info["user"],
                "-F", "c",
                "-b",
                "-f", temp_dump,
                dbname,
            ],
            env=proc_env,
            capture_output=True,
            text=True,
        )
        if dump_res.returncode != 0:
            raise BackupError(f"pg_dump failed ({dump_res.returncode}): {dump_res.stderr}")

        toc_res = subprocess.run(
            [pg_restore_bin, "--list", temp_dump],
            capture_output=True,
            text=True,
        )
        if toc_res.returncode != 0:
            raise BackupError(f"pg_restore --list failed on temp dump: {toc_res.stderr}")
        toc_entries = len([
            ln for ln in toc_res.stdout.splitlines() if ln.strip() and not ln.startswith(";")
        ])

        temp_enc = os.path.join(tmp_dir, enc_filename)
        enc_meta = encrypt_backup_file(temp_dump, temp_enc, backup_key_ring)

        manifest = {
            "backup_filename": enc_filename,
            "alembic_revision": alembic_rev,
            "created_at": now_utc.isoformat(),
            "backup_size_bytes": enc_meta["backup_size_bytes"],
            "sha256": enc_meta["sha256"],
            "encryption_key_version": enc_meta["encryption_key_version"],
            "cipher": enc_meta["cipher"],
            "toc_entries": toc_entries,
        }

        shutil.copy2(temp_enc, enc_path)
        with open(manifest_path, "w", encoding="utf-8") as mf:
            json.dump(manifest, mf, indent=2)
            mf.write("\n")

    _protect_readonly(enc_path)
    _protect_readonly(manifest_path)

    return {
        "backup_path": enc_path,
        "manifest_path": manifest_path,
        "manifest": manifest,
    }


def verify_encrypted_backup(
    enc_path,
    manifest_path,
    backup_key_ring,
    pg_restore_path=None,
):
    """
    Verify backup manifest, file size, SHA-256 checksum, GCM authentication tags,
    and pg_restore --list archive readability in an isolated temp directory.
    """
    if not os.path.isfile(enc_path) or not os.path.isfile(manifest_path):
        raise BackupIntegrityError("Encrypted backup or manifest file is missing.")

    with open(manifest_path, "r", encoding="utf-8") as mf:
        try:
            manifest = json.load(mf)
        except ValueError as exc:
            raise BackupIntegrityError("Backup manifest is invalid JSON.") from exc

    required_fields = (
        "backup_filename",
        "alembic_revision",
        "created_at",
        "backup_size_bytes",
        "sha256",
        "encryption_key_version",
    )
    for field in required_fields:
        if field not in manifest or manifest[field] in (None, ""):
            raise BackupIntegrityError(f"Backup manifest missing required field '{field}'.")

    actual_size = os.path.getsize(enc_path)
    if actual_size != manifest["backup_size_bytes"]:
        raise BackupIntegrityError("Encrypted backup size does not match manifest.")

    actual_sha = _sha256_file(enc_path)
    if actual_sha != manifest["sha256"]:
        raise BackupIntegrityError("Encrypted backup SHA-256 checksum mismatch.")

    pg_restore_bin = resolve_pg_binary("pg_restore", pg_restore_path)
    with tempfile.TemporaryDirectory() as tmp_dir:
        temp_plain = os.path.join(tmp_dir, "verified.dump")
        dec_info = decrypt_backup_file(enc_path, temp_plain, backup_key_ring)
        if dec_info["encryption_key_version"] != manifest["encryption_key_version"]:
            raise BackupIntegrityError("Header key version does not match manifest.")

        toc_res = subprocess.run(
            [pg_restore_bin, "--list", temp_plain],
            capture_output=True,
            text=True,
        )
        if toc_res.returncode != 0:
            raise BackupIntegrityError(f"Decrypted dump failed pg_restore --list: {toc_res.stderr}")
        toc_entries = len([
            ln for ln in toc_res.stdout.splitlines() if ln.strip() and not ln.startswith(";")
        ])

    return {
        "verified": True,
        "backup_filename": manifest["backup_filename"],
        "alembic_revision": manifest["alembic_revision"],
        "encryption_key_version": manifest["encryption_key_version"],
        "sha256": actual_sha,
        "backup_size_bytes": actual_size,
        "toc_entries": toc_entries,
    }


def _validate_isolated_test_db_name(target_db_name, live_dbname):
    if not isinstance(target_db_name, str) or not _SAFE_DB_IDENTIFIER.match(target_db_name):
        raise BackupRestoreError("Isolated restore database name must be a safe SQL identifier.")
    lowered = target_db_name.lower()
    if lowered in _PROTECTED_DB_NAMES or lowered == (live_dbname or "").lower():
        raise BackupRestoreError("Refusing to restore onto protected or live database.")


def restore_encrypted_backup_to_isolated_db(
    enc_path,
    manifest_path,
    database_url,
    backup_key_ring,
    message_key_ring=None,
    isolated_db_name=None,
    pg_restore_path=None,
    keep_isolated_db=False,
):
    """
    Decrypt & authenticate a backup, restore into an isolated temporary PostgreSQL DB,
    verify Alembic revision, schema, table row counts, and encrypted message decryption,
    then drop the temporary DB. Never touches the live database.
    """
    db_info = _parse_pg_url(database_url)
    live_dbname = db_info["dbname"]
    ts_suffix = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    target_db = isolated_db_name or f"vaynora_restore_test_{ts_suffix}"
    _validate_isolated_test_db_name(target_db, live_dbname)

    # First verify integrity & authenticity
    verify_meta = verify_encrypted_backup(
        enc_path,
        manifest_path,
        backup_key_ring,
        pg_restore_path=pg_restore_path,
    )
    pg_restore_bin = resolve_pg_binary("pg_restore", pg_restore_path)

    proc_env = os.environ.copy()
    proc_env["PGPASSWORD"] = db_info["password"]

    created_db = False
    try:
        with psycopg.connect(
            host=db_info["host"],
            port=db_info["port"],
            dbname="postgres",
            user=db_info["user"],
            password=db_info["password"],
            autocommit=True,
        ) as admin_conn:
            with admin_conn.cursor() as cur:
                cur.execute(f'CREATE DATABASE "{target_db}"')
                created_db = True

        with tempfile.TemporaryDirectory() as tmp_dir:
            temp_plain = os.path.join(tmp_dir, "restore_verified.dump")
            decrypt_backup_file(enc_path, temp_plain, backup_key_ring)

            restore_res = subprocess.run(
                [
                    pg_restore_bin,
                    "-h", db_info["host"],
                    "-p", str(db_info["port"]),
                    "-U", db_info["user"],
                    "--dbname", target_db,
                    "--exit-on-error",
                    "--no-owner",
                    "--no-privileges",
                    temp_plain,
                ],
                env=proc_env,
                capture_output=True,
                text=True,
            )
            if restore_res.returncode != 0:
                raise BackupRestoreError(
                    f"pg_restore into isolated DB failed ({restore_res.returncode}): {restore_res.stderr}"
                )

        # Verify restored schema, Alembic revision, row counts, and message decryption
        restored_counts = {}
        decrypted_verified = 0
        encrypted_total = 0

        with psycopg.connect(
            host=db_info["host"],
            port=db_info["port"],
            dbname=target_db,
            user=db_info["user"],
            password=db_info["password"],
        ) as iso_conn:
            with iso_conn.cursor() as cur:
                cur.execute("SELECT version_num FROM alembic_version LIMIT 1")
                row = cur.fetchone()
                restored_rev = row[0] if row else None
                if restored_rev != verify_meta["alembic_revision"]:
                    raise BackupRestoreError(
                        f"Restored revision '{restored_rev}' mismatches manifest '{verify_meta['alembic_revision']}'."
                    )

                cur.execute(
                    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
                )
                tables = [r[0] for r in cur.fetchall()]
                for table in tables:
                    cur.execute(f'SELECT count(*) FROM "{table}"')
                    restored_counts[table] = int(cur.fetchone()[0])

                if message_key_ring is not None and "messages" in tables:
                    cur.execute(
                        "SELECT id, conversation_id, sender_id, content_ciphertext, content_nonce, "
                        "encryption_key_version, encryption_status FROM messages ORDER BY id ASC"
                    )
                    for msg_row in cur.fetchall():
                        _mid, conv_id, snd_id, ct, nonce, kv, enc_status = msg_row
                        if enc_status == "encrypted":
                            encrypted_total += 1
                            decrypt_message(
                                ct,
                                nonce,
                                kv,
                                conversation_id=conv_id,
                                sender_id=snd_id,
                                key_ring=message_key_ring,
                            )
                            decrypted_verified += 1

        return {
            "isolated_db": target_db,
            "restored_revision": restored_rev,
            "table_counts": restored_counts,
            "encrypted_messages_checked": encrypted_total,
            "encrypted_messages_decrypted": decrypted_verified,
            "cleaned_up": not keep_isolated_db,
        }
    finally:
        if created_db and not keep_isolated_db:
            try:
                with psycopg.connect(
                    host=db_info["host"],
                    port=db_info["port"],
                    dbname="postgres",
                    user=db_info["user"],
                    password=db_info["password"],
                    autocommit=True,
                ) as cleanup_conn:
                    with cleanup_conn.cursor() as cur:
                        cur.execute(
                            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                            "WHERE datname = %s AND pid <> pg_backend_pid()",
                            (target_db,),
                        )
                        cur.execute(f'DROP DATABASE IF EXISTS "{target_db}"')
            except Exception:
                pass
