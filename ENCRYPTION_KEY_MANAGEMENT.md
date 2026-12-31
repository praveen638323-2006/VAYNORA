# VAYNORA – Encryption & Key Management Specification (M2)

**Implemented Modules:**
- `backend/services/key_manager.py`
- `backend/services/encryption_service.py`
- `backend/config.py` (`KEY_PROVIDER`, `MESSAGE_ACTIVE_KEY_VERSION`, `MESSAGE_ENCRYPTION_KEYS`)
- `backend/app.py` (startup validation via `validate_key_configuration`)

---

## 1. Encryption Format & Cryptographic Primitives

- **Library:** Python `cryptography==51.0.1` (`cryptography.hazmat.primitives.ciphers.aead.AESGCM`).
- **Cipher:** `AES-256-GCM` (256-bit symmetric keys, 96-bit nonces, 128-bit GCM authentication tags).
- **Encoding:** Both `ciphertext` (which includes the trailing 16-byte GCM authentication tag produced by `AESGCM.encrypt`) and `nonce` are stored/returned as strict ASCII base64 strings.
- **Returned Encryption Envelope (`encrypt_message`):**
  ```json
  {
    "ciphertext": "<base64(ciphertext || 16-byte-tag)>",
    "nonce": "<base64(12-byte-nonce)>",
    "key_version": "v1",
    "algorithm": "AES-256-GCM"
  }
  ```

---

## 2. Nonce Generation Policy

- Every call to `encrypt_message()` generates a fresh **12-byte (96-bit)** cryptographically random nonce via `os.urandom(12)`.
- Because a fresh CSPRNG nonce is generated per encryption call—including message edits and future key rotations—a `(key_version, nonce)` pair is never reused.
- `validate_encrypted_payload()` rejects any nonce that is not valid strict base64 or does not decode to exactly `12` bytes.

---

## 3. Additional Authenticated Data (AAD) Design

To prevent ciphertext substitution or replay across conversations, senders, or key versions, every `AES-256-GCM` operation binds immutable context into AAD:

```text
vaynora:msg:v1|conv=<conversation_id>|sender=<sender_id>|kv=<key_version>
```

- `conversation_id` and `sender_id` are strictly validated positive integers (`bool` rejected).
- Any alteration to `conversation_id`, `sender_id`, or `key_version` fails GCM tag verification (`InvalidTag` -> `DecryptionError`).

---

## 4. Key Versioning & Storage Separation

- Encryption keys are **never** stored in PostgreSQL, hardcoded in application source code, logged, or returned over any HTTP/Socket.IO API.
- `KeyRing` holds a mapping `{version: 32-byte-raw-key}` plus one designated `active_version`.
- Valid key version identifiers match `^[a-zA-Z0-9._-]{1,32}$` (e.g., `v1`, `v2`, `2026-12-v1`).
- Every key is decoded via strict base64 validation and **must equal exactly 32 bytes (256 bits)**. Keys of 8, 16, 24, 31, 33, or 64 bytes or malformed base64 fail startup immediately (`InvalidKeyError`).
- `repr(KeyRing)` and `get_key_ring_summary()` expose only non-secret metadata (`provider`, `active_key_version`, `configured_versions`).

---

## 5. Environment Configuration (Without Exposing Keys)

### Development Configuration (`backend/.env`, excluded from Git)
Generate a local 256-bit key cleanly without printing production secrets:
```bash
python -c "import os, base64; print(base64.b64encode(os.urandom(32)).decode())"
```
Set in `backend/.env`:
```ini
KEY_PROVIDER=env
MESSAGE_ACTIVE_KEY_VERSION=v1
MESSAGE_ENCRYPTION_KEYS={"v1":"<generated-base64-32-byte-key>"}
```

### Startup & Production Fail-Closed Rules
- When `FLASK_ENV=production` (`IS_PRODUCTION=True`):
  - `Config.validate_production()` calls `validate_key_configuration()`.
  - Startup **fails closed** (`MissingKeyError` / `InvalidKeyError` / `UnknownKeyVersionError`) if `MESSAGE_ENCRYPTION_KEYS` or `MESSAGE_ACTIVE_KEY_VERSION` is missing, malformed, or invalid.
  - The application **never** auto-generates a new production key on restart and **never** silently replaces existing keys.
- When `IS_PRODUCTION=False`:
  - If any key config variable is set, it is strictly validated at startup.
  - Calling `encrypt_message()`, `decrypt_message()`, or `get_active_key_version()` without configured keys fails closed (`MissingKeyError`) rather than generating an ephemeral key or falling back to plaintext.

---

## 6. Decryption & Validation Process

`decrypt_message(ciphertext, nonce, key_version, conversation_id, sender_id)` performs:
1. `validate_encrypted_payload()` verifies non-empty strings, strict base64 encoding, `12`-byte nonce, and `>= 16`-byte ciphertext+tag payload.
2. `build_message_aad()` reconstructs `vaynora:msg:v1|conv=...|sender=...|kv=...`.
3. `KeyRing.get_key(key_version)` retrieves the key matching the record's stored `key_version` (supporting historical versions for decryption, raising `UnknownKeyVersionError` otherwise).
4. `AESGCM(key).decrypt(nonce, ciphertext, aad)` validates the 128-bit GCM authentication tag. Tampering, wrong key, wrong nonce, or modified AAD raises `DecryptionError`.
5. Plaintext is decoded strictly as UTF-8 (supporting English, Tamil, emojis, and multiline text). There is zero fallback to returning raw ciphertext or plaintext.

---

## 7. Key Rotation & Rollback Strategy

### Controlled Rotation (`v1` -> `v2`)
1. Generate a new 32-byte base64 key for `v2`.
2. Update `MESSAGE_ENCRYPTION_KEYS` to include **both** `v1` and `v2`:
   `{"v1":"<old-key>","v2":"<new-key>"}`
3. Update `MESSAGE_ACTIVE_KEY_VERSION=v2` and reload/restart application workers.
4. All new encryptions (`encrypt_message`) use `v2`, while existing `v1` records continue decrypting seamlessly.
5. In M3/M4+, re-encrypt `v1` rows to `v2` in verified batches; only retire `v1` after confirming zero database rows still reference `key_version='v1'`.

### Key Rotation Rollback
- Before retiring `v1`, rolling back active writes simply sets `MESSAGE_ACTIVE_KEY_VERSION=v1` while keeping both `v1` and `v2` present in `MESSAGE_ENCRYPTION_KEYS` so records written under `v2` remain readable.

---

## 8. Production KMS Integration Requirements

`KEY_PROVIDER=kms` maps to `KmsKeyProvider` in `backend/services/key_manager.py`, which currently fails closed by design until wired to an external cloud KMS SDK in deployment:
- **Envelope KMS Pattern (AWS KMS / GCP KMS / HashiCorp Vault):** Store a KMS-wrapped Data Encryption Key (DEK) per `key_version` or unwrap a KEK at worker startup into volatile process memory via IAM role / OIDC workload identity—never via static DB tables.
- **Separation of Duties:** Application database credentials (`DATABASE_URL`) and KMS unwrap IAM permissions (`kms:Decrypt`) must remain separate principals so SQL injection or stolen `.dump` snapshots cannot decrypt `messages`.

---

## 9. Known Limitations (M2 Boundary)

1. **Foundation Only in M2:** `messaging_service.py`, REST endpoints, Socket.IO handlers, and `messages` PostgreSQL rows are **not** yet wired to `encrypt_message`/`decrypt_message` (scheduled for M3 plaintext backfill and M4 runtime integration).
2. **Process-Memory Key Storage (`EnvKeyProvider`):** Environment-variable keys reside in backend Python worker memory; runtime host compromise or `KMS` omission leaves keys accessible to the app process.
3. **Not End-to-End Encryption (E2EE):** Server-side AES-256-GCM protects database storage and backups; future zero-knowledge E2EE requires client-side key agreement as documented in `SECURITY_ARCHITECTURE.md`.
