import base64
import binascii
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from services.key_manager import (
    KeyManagementError,
    get_active_key_ring,
)

ENCRYPTION_ALGORITHM = "AES-256-GCM"
NONCE_BYTES = 12
GCM_TAG_BYTES = 16


class EncryptionError(RuntimeError):
    """Base error for message encryption/decryption failures."""


class EncryptionValidationError(EncryptionError):
    """Raised when plaintext, metadata, or encrypted payload format is invalid."""


class DecryptionError(EncryptionError):
    """Raised when ciphertext fails authentication or cannot be decrypted."""


def _validate_positive_int(value, field_name):
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise EncryptionValidationError(f"{field_name} must be a positive integer.")
    return value


def build_message_aad(conversation_id, sender_id, key_version):
    """
    Construct immutable Additional Authenticated Data (AAD) binding each message
    ciphertext to its conversation, sender, and key version.
    """
    conv_id = _validate_positive_int(conversation_id, "conversation_id")
    snd_id = _validate_positive_int(sender_id, "sender_id")
    if not isinstance(key_version, str) or not key_version.strip():
        raise EncryptionValidationError("key_version must be a non-empty string.")
    aad_str = f"vaynora:msg:v1|conv={conv_id}|sender={snd_id}|kv={key_version.strip()}"
    return aad_str.encode("utf-8")


def get_active_key_version(key_ring=None):
    """Return the active encryption key version or fail closed if unconfigured."""
    ring = key_ring if key_ring is not None else get_active_key_ring()
    return ring.active_version


def validate_encrypted_payload(ciphertext, nonce, key_version):
    """
    Validate encrypted payload shape and decode binary components strictly.
    Returns (ciphertext_bytes, nonce_bytes, cleaned_key_version).
    """
    if not isinstance(key_version, str) or not key_version.strip():
        raise EncryptionValidationError("Missing or invalid key_version.")
    clean_version = key_version.strip()

    if not isinstance(nonce, str) or not nonce.strip():
        raise EncryptionValidationError("Missing or invalid nonce.")
    if not isinstance(ciphertext, str) or not ciphertext.strip():
        raise EncryptionValidationError("Missing or invalid ciphertext.")

    try:
        nonce_bytes = base64.b64decode(nonce.strip(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise EncryptionValidationError("Nonce is not valid base64.") from exc

    if len(nonce_bytes) != NONCE_BYTES:
        raise EncryptionValidationError(
            f"Nonce must be exactly {NONCE_BYTES} bytes."
        )

    try:
        ciphertext_bytes = base64.b64decode(ciphertext.strip(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise EncryptionValidationError("Ciphertext is not valid base64.") from exc

    if len(ciphertext_bytes) < GCM_TAG_BYTES:
        raise EncryptionValidationError("Ciphertext payload is shorter than GCM authentication tag.")

    return ciphertext_bytes, nonce_bytes, clean_version


def encrypt_message(
    plaintext,
    conversation_id,
    sender_id,
    key_version=None,
    key_ring=None,
):
    """
    Encrypt plaintext message content with AES-256-GCM using a unique 12-byte
    random nonce and AAD bound to conversation_id, sender_id, and key_version.
    """
    if not isinstance(plaintext, str):
        raise EncryptionValidationError("Message plaintext must be a string.")

    ring = key_ring if key_ring is not None else get_active_key_ring()
    if key_version is not None:
        resolved_version = key_version.strip() if isinstance(key_version, str) else ""
        key_bytes = ring.get_key(resolved_version)
    else:
        resolved_version, key_bytes = ring.get_active_key()

    nonce_bytes = os.urandom(NONCE_BYTES)
    aad = build_message_aad(conversation_id, sender_id, resolved_version)
    plaintext_bytes = plaintext.encode("utf-8")

    ciphertext_bytes = AESGCM(key_bytes).encrypt(nonce_bytes, plaintext_bytes, aad)

    return {
        "ciphertext": base64.b64encode(ciphertext_bytes).decode("ascii"),
        "nonce": base64.b64encode(nonce_bytes).decode("ascii"),
        "key_version": resolved_version,
        "algorithm": ENCRYPTION_ALGORITHM,
    }


def decrypt_message(
    ciphertext,
    nonce,
    key_version,
    conversation_id,
    sender_id,
    key_ring=None,
):
    """
    Authenticate and decrypt an AES-256-GCM message payload.
    Never falls back to plaintext and raises DecryptionError on tampering or wrong key.
    """
    ciphertext_bytes, nonce_bytes, clean_version = validate_encrypted_payload(
        ciphertext, nonce, key_version
    )
    aad = build_message_aad(conversation_id, sender_id, clean_version)

    ring = key_ring if key_ring is not None else get_active_key_ring()
    try:
        key_bytes = ring.get_key(clean_version)
    except KeyManagementError:
        raise

    try:
        plaintext_bytes = AESGCM(key_bytes).decrypt(nonce_bytes, ciphertext_bytes, aad)
    except InvalidTag as exc:
        raise DecryptionError("Ciphertext authentication tag verification failed.") from exc

    try:
        return plaintext_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise DecryptionError("Decrypted payload is not valid UTF-8.") from exc
