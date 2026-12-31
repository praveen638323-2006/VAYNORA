# VAYNORA – Security Architecture & Encryption Blueprint

**Document Version:** 1.0 (Milestone M1)  
**Verified Baseline Alembic Revision:** `a9c4d7e2b810`  
**Scope:** Application-level encryption at rest, versioned key management, resumable data migration, encrypted backups & isolated restore verification, transport security, JWT/outbox hardening, plus future architectures for media security and end-to-end encryption (E2EE).

> **Important Security Honesty Statement:**  
> Upon completion of Milestones M1–M8, VAYNORA enforces **application-level encryption at rest (AES-256-GCM)** combined with **TLS transport security (HTTPS/WSS/PostgreSQL SSL)**. This is **NOT End-to-End Encryption (E2EE)** because the application server holds access to decryption keys during active message processing. True client-side E2EE is specified solely as a future architecture in Section 9.

---

## 1. Verified Baseline State (Pre-Upgrade)

Inspected in Milestone M1 prior to any security schema or code modifications:

- **Database:** PostgreSQL (`vaynora_db`), Alembic head `a9c4d7e2b810`.
- **Recorded Pre-Upgrade Table Counts:**
  - `users`: 3
  - `conversations`: 3
  - `conversation_members`: 5
  - `messages`: 1
  - `message_receipts`: 0
  - `workspaces`: 0
  - `workspace_members`: 0
  - `workspace_invitations`: 0
  - `workspace_activities`: 0
  - `alembic_version`: 1
- **Baseline Pre-Change Backup:**
  - Artifact: `D:\Tech-Vedhu project\backups\vaynora_db\vaynora_db_a9c4d7e2b810_20261215T170143Z.dump` (custom format, `41,144` bytes, read-only protected)
  - SHA-256: `96e6045cc9d1127b2a29b05878b8c64e0d9760416f61776458d5ea8e2ab4dfe0`
  - Verified readable via `pg_restore --list` (`111` TOC entries).

---

## 2. Chat Message Encryption at Rest (Implemented in M2 Foundation; Integrated in M3/M4)

Implemented modules: `backend/services/encryption_service.py` and `backend/services/key_manager.py` (using pinned `cryptography==51.0.1`). Existing `messages` records and live REST/Socket.IO routes remain untouched until M3/M4.

### 2.1 Cryptographic Primitive & Envelope Format
- **Library:** Python `cryptography` (`cryptography.hazmat.primitives.ciphers.aead.AESGCM`).
- **Cipher:** `AES-256-GCM` (256-bit key, 96-bit unique CSPRNG nonce via `os.urandom(12)`, 128-bit authentication tag).
- **Nonce Policy:** A fresh 12-byte random nonce is generated for **every** encryption operation (initial send, message edit, key rotation re-encryption, and migration backfill). A `(key_version, nonce)` pair is never reused.
- **Additional Authenticated Data (AAD):**  
  Every ciphertext authenticates immutable context metadata so ciphertext cannot be transplanted across conversations, senders, or key versions:
  ```text
  vaynora:msg:v1|conv=<conversation_id>|sender=<sender_id>|kv=<key_version>
  ```
- **Tamper Detection:** On decryption, `AESGCM.decrypt` verifies the 128-bit GCM tag against ciphertext + nonce + AAD. Any bit flip in ciphertext, nonce, `conversation_id`, `sender_id`, or `key_version` raises `InvalidTag` and fails safely without returning corrupted text or leaking keys/plaintext in logs.
- **Logging Hygiene:** The encryption service, exception handlers, and Flask loggers never log plaintext message contents, raw keys, or base64 key materials.

### 2.2 Schema Design (Backward-Compatible Transition in M3)
- `messages` receives additive, nullable columns first:
  - `content_ciphertext` (`Text` or `LargeBinary`, base64-encoded AES-GCM ciphertext + tag)
  - `content_nonce` (`String(32)` / `LargeBinary(12)`, base64-encoded 96-bit nonce)
  - `key_version` (`String(32)`, indexed, identifying the KEK/DEK version used)
  - `encryption_state` (`String(20)`, default `'plaintext'`, values: `'plaintext'`, `'encrypted'`)
- During M3 backfill and M4 cutover, decrypted `content` is returned transparently to authorized conversation members; plaintext `content` storage is retired only after batch verification confirms 100% of rows decrypt cleanly and row counts match.

---

## 3. Versioned Key Management Architecture (M2 Target)

- **Key Separation:** Encryption keys are never stored in PostgreSQL, committed to Git, or derived from database fields.
- **Key Registry Configuration:**
  - `MESSAGE_ACTIVE_KEY_VERSION` (e.g., `v1`)
  - `MESSAGE_ENCRYPTION_KEYS` (JSON mapping `version -> base64(32-byte key)`, e.g., `{"v1": "..."}`)
  - Optional KMS adapter hook (`KEY_PROVIDER=env|kms`) enabling production integration with AWS KMS, Google Cloud KMS, or HashiCorp Vault without changing caller code.
- **Fail-Closed Startup Validation:**
  - In `FLASK_ENV=production`, `Config.validate_production` fails startup if `MESSAGE_ACTIVE_KEY_VERSION` is missing, absent from `MESSAGE_ENCRYPTION_KEYS`, or any configured key fails 256-bit validation.
  - The server **never** auto-generates random production keys on restart and **never** silently overwrites historical keys needed to decrypt older `key_version` messages.
- **Key Rotation Workflow:**
  1. Add new version `v2` to `MESSAGE_ENCRYPTION_KEYS` while retaining `v1`.
  2. Switch `MESSAGE_ACTIVE_KEY_VERSION=v2` so all new writes/edits use `v2`.
  3. Optionally run the resumable re-encryption worker to upgrade `v1` records to `v2`.
  4. Retain `v1` in read-only keyring until zero rows reference `key_version='v1'`.

---

## 4. Resumable Plaintext History Migration & Integration (M3 & M4 Targets)

- **Resumable Batch Migration (`M3`):**
  - Selects `messages` rows where `encryption_state = 'plaintext'` ordered by `id ASC` in configurable batches (`batch_size=100`).
  - Encrypts each row preserving `id`, `conversation_id`, `sender_id`, `client_message_id`, `created_at`, `updated_at`.
  - Immediately runs a round-trip decryption check against the original plaintext in memory before committing the batch (`assert decrypted == original_plaintext`).
  - Skips any row where `encryption_state == 'encrypted'` and `content_ciphertext` is already populated, preventing double encryption on interrupted/re-run migrations.
  - Compares total message count and decrypted parity before clearing legacy plaintext (`content` replaced with `"[encrypted]"` or `NULL` once nullable migration is applied).
- **REST & Socket.IO Integration (`M4`):**
  - Centralized inside `services/messaging_service.py` so `POST/GET/PUT/DELETE` REST routes, `send_message`/`edit_message`/`delete_message` Socket.IO handlers, pagination, `?after_id` reconnect sync, and workspace channels share one audited encryption/decryption path after `verify_conversation_access`.

---

## 5. Encrypted Backups & Isolated Restore Verification (M5 Target)

- **Format:** `pg_dump --format=custom` piped into authenticated **AES-256-GCM** chunked encryption (or `age` recipient encryption).
- **Key Separation:** Backup decryption key / passphrase is kept strictly outside the application runtime `.env` and never saved alongside `.dump.enc` files.
- **Manifest & Immutability:** Each backup produces:
  - `<dbname>_<alembic_rev>_<utc_ts>.dump.enc` (refuses overwrite if file exists, read-only permissions applied)
  - `<dbname>_<alembic_rev>_<utc_ts>.manifest.json` (`timestamp_utc`, `alembic_revision`, `table_counts`, `cipher`, `sha256_ciphertext`, `sha256_plaintext`)
- **Automated Verification Pipeline:**  
  `pg_dump -Fc` -> Encrypt -> Verify `.sha256` -> Decrypt to temp buffer/file -> `pg_restore` into an **isolated temporary test database** -> Verify schema revision & exact table row counts -> Drop temporary test database. Live `vaynora_db` is never overwritten during verification.

---

## 6. Transport Security (HTTPS / WSS / Database TLS) (M6 Target)

- **Proxy Trust:** Configure `werkzeug.middleware.proxy_fix.ProxyFix` (`x_for=1, x_proto=1, x_host=1`) behind Cloudflare/Render TLS terminators only when explicitly enabled via `TRUST_PROXY_HOPS`, preventing arbitrary `X-Forwarded-*` spoofing.
- **HTTPS & HSTS:** When `IS_PRODUCTION=True`, redirect plain HTTP requests to HTTPS, emit `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Content-Security-Policy`.
- **Database TLS & CORS Validation:** In production, `Config.validate_production` validates that `DATABASE_URL` includes `sslmode=require` (or `verify-full`) and `CORS_ORIGINS` uses `https://` origins (never `*` or `http://`).
- **Local Development Safety:** HTTP/WS continues to work seamlessly when `FLASK_ENV=development` (`IS_PRODUCTION=False`).

---

## 7. JWT, Authentication & Offline Outbox Hardening (M7 Target)

- **JWT & Session Lifecycle:**
  - Short-lived access JWTs (`15m` configurable) + rotating opaque/JWT refresh tokens backed by server-side `token_blocklist` / `user_sessions` revocation table (so logout and security invalidations take effect immediately server-side).
  - Support `HttpOnly; Secure; SameSite=Lax` cookie transport (or dual-compatible Authorization header + HttpOnly refresh cookie for SPA transitions without breaking existing automated tests).
- **Invitation Token Storage:** Replace plaintext `workspace_invitations.token` persistence with `SHA-256` digest (`token_hash`) storage.
- **Auth Rate Limiting:** Sliding-window / Redis-ready rate limiting on `/api/auth/login`, `/api/auth/register`, and `/api/auth/refresh`.
- **Offline Outbox Protection (`frontend/src/utils/outboxStorage.js`):**
  - Replace plaintext `localStorage` message drafts with WebCrypto `AES-GCM` encryption keyed to an ephemeral session key (stored in memory / `sessionStorage`, cleared immediately on logout or tab closure) while retaining per-user key isolation (`vaynora_outbox:<userId>`) and retry/backoff behavior.

---

## 8. Future Architecture: File & Media Security (Not Implemented in Current Scope)

When file and media uploads are introduced in future phases:
- **Storage:** Private object storage bucket (e.g., Cloudflare R2 / S3 with public access blocked); zero unauthenticated static file serving.
- **Encryption:** Per-file `AES-256-GCM` envelope encryption or server-side KMS encryption (`SSE-KMS`) with metadata binding (`uploader_id`, `conversation_id`, `file_id`).
- **Validation & Scanning:** Server-side MIME magic-byte inspection (`python-magic`), strict allowlisted content types, hard file-size ceilings, filename sanitization, and asynchronous malware scanning (`ClamAV`) gating download availability (`scan_status = 'clean'`).
- **Authorization:** Membership-checked endpoint (`verify_conversation_access`) issues short-lived (`<= 60s`), single-purpose signed download URLs.

---

## 9. Future Architecture: End-to-End Encryption (E2EE) (Design Only)

VAYNORA does **not** implement E2EE today and never claims E2EE for server-side AEAD. A future zero-knowledge E2EE mode would require:
- **Device Identity & Key Agreement:** Per-device `X25519` long-term identity keys, signed prekeys, and one-time prekeys registered to a public key directory; `X3DH` authenticated session establishment.
- **Message Ratcheting & Groups:** `Double Ratchet` (via audited libsodium/`libsignal` bindings—never custom crypto primitives) for 1:1 chats; `MLS` (RFC 9420) or `Sender Keys` for groups and workspace channels with re-keying on member removal.
- **Multi-Device & Recovery:** Device-linking verification QR/SAS codes (Safety Numbers), key-change warnings, and user-managed encrypted key backup (recovery passphrase -> Argon2id -> encrypted key bundle).
- **AI & Search Tradeoffs:** Server cannot search ciphertext or summarize E2EE chats; Phase 4 AI capabilities must require explicit user opt-in and client-side decryption or ephemeral user-consented delegation.
