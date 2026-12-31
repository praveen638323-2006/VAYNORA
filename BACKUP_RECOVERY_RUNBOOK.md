# VAYNORA Backup & Recovery Runbook

**Document Scope:** Milestone M5 — Encrypted PostgreSQL Backup, Integrity Verification, Key Retention, and Isolated Restoration  
**Database Target:** `vaynora_db` (PostgreSQL custom-format dumps)  
**Verified Alembic Revision:** `e1f9b3c4a702`

---

## 1. Encryption Architecture & Artifact Format

VAYNORA encrypts PostgreSQL custom-format (`pg_dump -F c`) backups using authenticated encryption **before** writing final backup artifacts to the backup directory (`D:\Tech-Vedhu project\backups\vaynora_db\`). Plaintext staging dumps exist only briefly in an OS temporary directory and are removed immediately inside a `finally` block.

- **Cipher:** `AES-256-GCM-HKDF-SHA256` (chunked `AES-256-GCM`, 64 KiB chunks)
- **Magic Header (`12` bytes):** `VAYNORABK01\x00`
- **Metadata Header:**
  - `16`-byte random salt (used with HKDF-SHA256 per backup file to derive the file data-encryption key)
  - Length-prefixed UTF-8 `key_version` (e.g., `bk-v1`)
  - `4`-byte chunk size (`65536` bytes)
- **Authenticated Header Binding (AAD):** Each chunk binds the full file header + 8-byte chunk index + 1-byte final-chunk flag (`0x00` intermediate / `0x01` final) in AES-GCM AAD, preventing chunk reordering, truncation, extension, or header tampering.
- **Artifact Protection:** Both `.dump.enc` and `.manifest.json` are marked read-only (`0444`) upon creation, and existing backup filenames are never overwritten.

### Backup Manifest (`.manifest.json`)

Every encrypted backup produces a sibling `.manifest.json` containing:
- `backup_filename`
- `alembic_revision`
- `created_at` (UTC ISO-8601 timestamp)
- `backup_size_bytes`
- `sha256` (SHA-256 digest of `.dump.enc`)
- `encryption_key_version`
- `cipher` (`AES-256-GCM-HKDF-SHA256`)
- `toc_entries` (count of PostgreSQL archive TOC items verified prior to encryption)

---

## 2. Backup Key Management & Separation

1. **Strict Separation:** Backup encryption keys (`bk-v1`, etc.) MUST NOT be stored inside PostgreSQL, committed to Git, hardcoded in application code, or placed inside the backup storage directory (`D:\Tech-Vedhu project\backups\vaynora_db\`).
2. **Configuration Options (`backend/services/backup_service.py`):**
   - Environment variables (documented in `backend/.env.example`):
     - `BACKUP_ACTIVE_KEY_VERSION`
     - `BACKUP_ENCRYPTION_KEYS` (JSON object mapping version IDs to base64/urlsafe-base64 32-byte keys)
     - `BACKUP_RETENTION_COUNT` (default `7`)
   - Separate external key ring file (local verification default outside repo & backup storage):
     - `C:\Users\PRAVEENKUMAR S\.vaynora_keys\backup_keyring.json`
3. **Production Deployment Target:** Store backup wrapping keys in an isolated KMS / secrets manager separate from the PostgreSQL host and backup bucket credentials.

---

## 3. Key Retention Policy (Critical)

Restoring an encrypted backup recovers **encrypted `messages` rows (`content_ciphertext`, `content_nonce`, `encryption_key_version`)**. Therefore, two independent key rings must be retained cleanly:

1. **Backup Key Ring (`bk-v1`, ...):** Retain every historical backup key version for as long as any `.dump.enc` artifact encrypted with that version remains in archival retention. Never delete a backup key before its corresponding `.dump.enc` files are retired.
2. **Application Message Key Ring (`v1`, ...):** Retain every historical message encryption key version referenced by any backup still eligible for restoration. Rotating the active message key (`v1` -> `v2`) MUST keep `v1` available in `MESSAGE_ENCRYPTION_KEYS` / KMS so restored backups remain decryptable.

---

## 4. Historical Unencrypted Backups Notice

> [!WARNING]
> **Plaintext Exposure in Pre-M5 Historical Dumps**
>
> Three historical baseline/checkpoint `.dump` files in `D:\Tech-Vedhu project\backups\vaynora_db\` were created **before** M5 backup encryption (and prior to/during M3/M4 backfill). They are **unencrypted** and retain plaintext `messages.content` from that point in time:
> - `vaynora_db_a9c4d7e2b810_20261215T170143Z.dump` (pre-M2 baseline, plaintext messages)
> - `vaynora_db_a9c4d7e2b810_20261215T171320Z_prem3.dump` (pre-M3 baseline, plaintext messages)
> - `vaynora_db_e1f9b3c4a702_20261215T173918Z_prebackfill.dump` (pre-M4 Step 2 backfill, plaintext `messages.content`)
>
> **Handling Rule:** Preserve these read-only artifacts intact during the transition window per milestone policy; do not assume they are encrypted; store/restrict access accordingly and retire/purge only under an approved post-M8 retention decision.

---

## 5. Operational Procedures

All commands run from `D:\Tech-Vedhu project\realtime-chat-app\backend` using `.\venv\Scripts\python.exe` and `backend/services/backup_service.py` (never pass live secrets on shell history; read from env or `C:\Users\PRAVEENKUMAR S\.vaynora_keys\backup_keyring.json`).

### 5.1 Create an Encrypted Backup

1. Load `DATABASE_URL` from `backend/.env` and `backup_key_ring` via `load_backup_key_ring(key_file_path=...)` or env vars.
2. Call `create_encrypted_backup(database_url, backup_dir, backup_key_ring)`.
3. Confirm `.dump.enc` and `.manifest.json` are created read-only in `D:\Tech-Vedhu project\backups\vaynora_db\`.

### 5.2 Verify Backup Integrity & Authenticity (Without Restoring)

1. Call `verify_encrypted_backup(enc_path, manifest_path, backup_key_ring)`.
2. The verifier checks:
   - Manifest JSON validity and filename match
   - File size and SHA-256 checksum match against `.manifest.json`
   - Decryption + AES-256-GCM tag verification across all chunks into a temporary staging file
   - PostgreSQL `pg_restore --list` readability and TOC count match
   - Immediate deletion of the temporary decrypted dump file

### 5.3 Isolated Test Restoration (Never Overwrites Live DB)

1. Call `restore_encrypted_backup_to_isolated_db(enc_path, manifest_path, database_url, backup_key_ring, message_key_ring=...)`.
2. Safety guards block any protected target name (`vaynora_db`, `postgres`, `template0`, `template1`).
3. The workflow creates an isolated temporary database (`vaynora_restore_test_<timestamp>`), decrypts and restores the archive via `pg_restore`, checks `alembic_version`, collects row counts across all tables, decrypts encrypted `messages` rows using `message_key_ring` (`conversation_id` + `sender_id` AAD) to confirm end-to-end recoverability, and drops the isolated database in a `finally` block (including after incomplete/failed restores).

### 5.4 Failure & Recovery Scenarios

- **Wrong backup key / tampered ciphertext / truncated or appended bytes:** `AES-GCM` raises `InvalidTag`, mapped to `BackupIntegrityError`; restore aborts before touching PostgreSQL.
- **Corrupted or altered `.manifest.json`:** Size/SHA-256 mismatch or missing manifest fields raises `BackupIntegrityError`.
- **PostgreSQL restore error mid-stream:** `BackupRestoreError` is raised and the temporary `vaynora_restore_test_*` database and temporary plaintext file are cleaned up in `finally` blocks, leaving `vaynora_db` untouched.
- **Disaster Recovery Promotion (Live Cutover — Operator Explicit Action Only):** Restore the verified `.dump.enc` to a fresh staging database (`keep_isolated_db=True`), validate application health and message decryption against the retained `MESSAGE_ENCRYPTION_KEYS`, and perform a controlled cutover rather than running `pg_restore` destructively over a live running database.
