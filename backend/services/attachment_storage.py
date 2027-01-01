"""Secure attachment validation, AES-256-GCM encryption at rest, and storage abstraction."""
from io import BytesIO
import logging
import os
from pathlib import Path
import re
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from services.key_manager import KeyManagementError, get_active_key_ring

logger = logging.getLogger("vaynora.attachments")

# Self-describing encrypted attachment header: 8-byte magic + 1-byte key-version len + key_version + 12-byte nonce
ENCRYPTED_HEADER_MAGIC = b"VYNENC1\x01"
NONCE_BYTES = 12

SAFE_STORAGE_NAME_RE = re.compile(r"^[a-f0-9]{32}(?:\.[a-z0-9]{1,8})?$")
SAFE_OBJECT_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{1,127}(?:\.[a-z0-9]{1,8})?$")
ALLOWED_STORAGE_PREFIXES = frozenset({"attachments", "moments", "avatars", "backgrounds"})

DANGEROUS_EXTENSIONS = frozenset({
    "exe", "dll", "bat", "cmd", "sh", "ps1", "vbs", "js", "mjs", "cjs",
    "php", "py", "rb", "jar", "msi", "scr", "com", "pif", "hta", "html", "htm", "svg",
})

# Trusted server-side magic-byte MIME detection
_EXTENSION_TO_CANONICAL_MIME = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "bmp": "image/bmp",
    "avif": "image/avif",
    "heic": "image/heic",
    "heif": "image/heif",
    "pdf": "application/pdf",
    "txt": "text/plain",
    "csv": "text/csv",
    "doc": "application/msword",
    "xls": "application/vnd.ms-excel",
    "ppt": "application/vnd.ms-powerpoint",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "zip": "application/zip",
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "wav": "audio/wav",
    "ogg": "audio/ogg",
    "aac": "audio/aac",
    "webm": "video/webm",
    "mp4": "video/mp4",
}

_VOICE_CANONICAL_MIMES = {
    "webm": "audio/webm",
    "ogg": "audio/ogg",
    "m4a": "audio/mp4",
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "aac": "audio/aac",
}


class AttachmentSecurityError(Exception):
    """Raised when an attachment fails validation, decryption, or storage access."""


def sanitize_original_filename(raw_name):
    """Reject path traversal / dangerous names and return a clean display filename."""
    if not isinstance(raw_name, str) or not raw_name.strip():
        return None
    if "\x00" in raw_name or ".." in raw_name or "/" in raw_name or "\\" in raw_name:
        return None
    cleaned = os.path.basename(raw_name.strip())
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", cleaned)
    cleaned = re.sub(r'[<>:"/\\|?*]+', "_", cleaned).strip(" .")
    if not cleaned:
        return None
    return cleaned[:200]


def validate_storage_name(storage_name):
    """Ensure physical storage key is strictly a UUID hex name with safe extension."""
    if not isinstance(storage_name, str) or not SAFE_STORAGE_NAME_RE.match(storage_name):
        raise AttachmentSecurityError("Invalid attachment storage identifier.")
    return storage_name


def detect_mime_and_verify_signature(payload, ext, message_type="file"):
    """Detect trusted MIME strictly from file bytes and verify consistency with extension."""
    if not payload:
        raise AttachmentSecurityError("The selected file is empty.")

    ext = (ext or "").lower().lstrip(".")
    if not ext or ext in DANGEROUS_EXTENSIONS:
        raise AttachmentSecurityError("This file type is not allowed.")

    if ext not in _EXTENSION_TO_CANONICAL_MIME:
        raise AttachmentSecurityError("This file type is not allowed.")

    if message_type == "voice" and ext not in _VOICE_CANONICAL_MIMES:
        raise AttachmentSecurityError("Unsupported voice recording format.")

    # Verify magic bytes strictly
    if ext == "png" and not payload.startswith(b"\x89PNG\r\n\x1a\n"):
        raise AttachmentSecurityError("File content does not match PNG signature.")
    if ext in {"jpg", "jpeg"} and not payload.startswith(b"\xff\xd8\xff"):
        raise AttachmentSecurityError("File content does not match JPEG signature.")
    if ext == "gif" and not payload.startswith((b"GIF87a", b"GIF89a")):
        raise AttachmentSecurityError("File content does not match GIF signature.")
    if ext == "webp" and not (len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WEBP"):
        raise AttachmentSecurityError("File content does not match WebP signature.")
    if ext == "bmp" and not (len(payload) >= 14 and payload[:2] == b"BM"):
        raise AttachmentSecurityError("File content does not match BMP signature.")
    if ext == "avif" and not (len(payload) >= 12 and payload[4:8] == b"ftyp" and payload[8:12] in {b"avif", b"avis", b"mif1"}):
        raise AttachmentSecurityError("File content does not match AVIF signature.")
    if ext in {"heic", "heif"} and not (
        len(payload) >= 12
        and payload[4:8] == b"ftyp"
        and payload[8:12] in {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"heif"}
    ):
        raise AttachmentSecurityError("File content does not match HEIC/HEIF signature.")
    if ext == "pdf" and not payload.startswith(b"%PDF-"):
        raise AttachmentSecurityError("File content does not match PDF signature.")
    if ext in {"doc", "xls", "ppt"} and not payload.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        raise AttachmentSecurityError("File content does not match legacy Office signature.")
    if ext in {"zip", "docx", "xlsx", "pptx"} and not payload.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
        raise AttachmentSecurityError("File content does not match archive/Office signature.")
    if ext == "webm" and not payload.startswith(b"\x1a\x45\xdf\xa3"):
        raise AttachmentSecurityError("File content does not match WebM signature.")
    if ext == "ogg" and not payload.startswith(b"OggS"):
        raise AttachmentSecurityError("File content does not match Ogg signature.")
    if ext == "wav" and not (len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WAVE"):
        raise AttachmentSecurityError("File content does not match WAV signature.")
    if ext in {"mp4", "m4a"} and not (len(payload) >= 8 and payload[4:8] in {b"ftyp", b"moov", b"mdat"}):
        raise AttachmentSecurityError("File content does not match MP4/M4A signature.")
    if ext == "mp3" and not (payload.startswith(b"ID3") or (len(payload) >= 2 and payload[0] == 0xFF and (payload[1] & 0xE0) == 0xE0)):
        raise AttachmentSecurityError("File content does not match MP3 signature.")
    if ext == "aac" and not (payload.startswith(b"ID3") or (len(payload) >= 2 and payload[0] == 0xFF and (payload[1] & 0xF0) == 0xF0)):
        raise AttachmentSecurityError("File content does not match AAC signature.")
    if ext in {"txt", "csv"} and b"\x00" in payload[:1024]:
        raise AttachmentSecurityError("Binary content is not allowed in text/CSV files.")

    return _VOICE_CANONICAL_MIMES[ext] if message_type == "voice" else _EXTENSION_TO_CANONICAL_MIME[ext]


def _build_aad(conversation_id, sender_id, storage_name):
    return f"vaynora-attachment|conv:{int(conversation_id)}|sender:{int(sender_id)}|name:{storage_name}".encode("utf-8")


def encrypt_attachment_bytes(payload, conversation_id, sender_id, storage_name, app_config):
    """Encrypt attachment bytes with AES-256-GCM using the active application key."""
    key_ring = get_active_key_ring(app_config)
    key_version = key_ring.active_version
    key = key_ring.get_key(key_version)
    if key is None:
        raise KeyManagementError("Active encryption key version is missing.")

    ver_bytes = key_version.encode("utf-8")
    if len(ver_bytes) > 64:
        raise KeyManagementError("Key version identifier is too long.")

    nonce = os.urandom(NONCE_BYTES)
    aad = _build_aad(conversation_id, sender_id, storage_name)
    ciphertext = AESGCM(key).encrypt(nonce, payload, aad)
    return ENCRYPTED_HEADER_MAGIC + bytes([len(ver_bytes)]) + ver_bytes + nonce + ciphertext


def decrypt_attachment_bytes(stored_bytes, conversation_id, sender_id, storage_name, app_config):
    """Decrypt self-describing VYNENC1 encrypted attachments; pass through legacy plaintext files."""
    if not stored_bytes.startswith(ENCRYPTED_HEADER_MAGIC):
        # Legacy pre-encryption attachment stored directly on disk
        return stored_bytes, False

    offset = len(ENCRYPTED_HEADER_MAGIC)
    if len(stored_bytes) < offset + 1 + NONCE_BYTES + 16:
        raise AttachmentSecurityError("Encrypted attachment file is corrupted.")

    ver_len = stored_bytes[offset]
    offset += 1
    if len(stored_bytes) < offset + ver_len + NONCE_BYTES + 16:
        raise AttachmentSecurityError("Encrypted attachment header is truncated.")

    key_version = stored_bytes[offset:offset + ver_len].decode("utf-8", errors="strict")
    offset += ver_len
    nonce = stored_bytes[offset:offset + NONCE_BYTES]
    ciphertext = stored_bytes[offset + NONCE_BYTES:]

    key_ring = get_active_key_ring(app_config)
    key = key_ring.get_key(key_version)
    if key is None:
        raise AttachmentSecurityError("Required encryption key version is unavailable.")

    aad = _build_aad(conversation_id, sender_id, storage_name)
    try:
        plaintext = AESGCM(key).decrypt(nonce, ciphertext, aad)
    except InvalidTag as exc:
        raise AttachmentSecurityError("Attachment integrity check failed (tampered or wrong key).") from exc
    return plaintext, True


class LocalAttachmentStorage:
    """Path-traversal-hardened local filesystem storage for development."""

    def __init__(self, base_dir, allow_named_objects=False):
        self.base_dir = Path(base_dir).resolve()
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.allow_named_objects = bool(allow_named_objects)

    def _safe_path(self, storage_name):
        if self.allow_named_objects:
            if not isinstance(storage_name, str) or not SAFE_OBJECT_NAME_RE.match(storage_name):
                raise AttachmentSecurityError("Invalid object storage identifier.")
        else:
            validate_storage_name(storage_name)
        candidate = (self.base_dir / storage_name).resolve()
        if not candidate.is_relative_to(self.base_dir):
            raise AttachmentSecurityError("Path traversal attempt rejected.")
        return candidate

    def put_bytes(self, storage_name, data, content_type="application/octet-stream"):
        target = self._safe_path(storage_name)
        target.write_bytes(data)

    def get_bytes(self, storage_name):
        path = self._safe_path(storage_name)
        if not path.is_file():
            return None
        return path.read_bytes()

    def exists(self, storage_name):
        try:
            return self._safe_path(storage_name).is_file()
        except AttachmentSecurityError:
            return False

    def delete(self, storage_name):
        try:
            self._safe_path(storage_name).unlink(missing_ok=True)
        except AttachmentSecurityError:
            pass

    def list_prefix(self, prefix):
        clean_prefix = str(prefix or "").strip()
        if not clean_prefix or ".." in clean_prefix or "/" in clean_prefix or "\\" in clean_prefix:
            return []
        matches = sorted(
            (p for p in self.base_dir.glob(f"{clean_prefix}*") if p.is_file()),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        return [p.name for p in matches]


class S3CompatibleAttachmentStorage:
    """Private S3 / Cloudflare R2-compatible object storage adapter."""

    def __init__(
        self,
        bucket,
        endpoint_url=None,
        region=None,
        access_key=None,
        secret_key=None,
        key_prefix="attachments",
        allow_named_objects=False,
    ):
        if not bucket:
            raise AttachmentSecurityError("S3_BUCKET is required when STORAGE_BACKEND=s3.")
        normalized_prefix = str(key_prefix or "attachments").strip().strip("/").lower()
        if normalized_prefix not in ALLOWED_STORAGE_PREFIXES:
            raise AttachmentSecurityError(f"Unsupported storage prefix: {normalized_prefix}")
        try:
            import boto3  # optional production dependency
        except ImportError as exc:
            raise AttachmentSecurityError(
                "boto3 is required for S3/R2 storage backend. Install boto3 or use STORAGE_BACKEND=local."
            ) from exc
        self.bucket = bucket
        self.key_prefix = normalized_prefix
        self.allow_named_objects = bool(allow_named_objects)
        # Backblaze B2 & S3-compatible providers reject boto3 1.36+ default flexible CRC checksum headers.
        client_kwargs = {
            "endpoint_url": endpoint_url or None,
            "region_name": region or "auto",
            "aws_access_key_id": access_key or None,
            "aws_secret_access_key": secret_key or None,
        }
        try:
            from botocore.config import Config as BotoConfig

            boto_cfg_kwargs = {
                "signature_version": "s3v4",
                "s3": {"addressing_style": "path"},
                "retries": {"max_attempts": 3, "mode": "standard"},
                "connect_timeout": 10,
                "read_timeout": 60,
            }
            try:
                boto_config = BotoConfig(
                    request_checksum_calculation="when_required",
                    response_checksum_validation="when_required",
                    **boto_cfg_kwargs,
                )
            except TypeError:
                boto_config = BotoConfig(**boto_cfg_kwargs)
            client_kwargs["config"] = boto_config
        except ImportError:
            pass
        self.client = boto3.client("s3", **client_kwargs)

    def _object_key(self, storage_name):
        if self.allow_named_objects:
            if not isinstance(storage_name, str) or not SAFE_OBJECT_NAME_RE.match(storage_name):
                raise AttachmentSecurityError("Invalid object storage identifier.")
        else:
            validate_storage_name(storage_name)
        return f"{self.key_prefix}/{storage_name}"

    def put_bytes(self, storage_name, data, content_type="application/octet-stream"):
        try:
            # Do not send ACL="private" — Cloudflare R2 and AWS S3 BucketOwnerEnforced reject ACL headers.
            self.client.put_object(
                Bucket=self.bucket,
                Key=self._object_key(storage_name),
                Body=data,
                ContentType=content_type,
            )
        except AttachmentSecurityError:
            raise
        except Exception as exc:
            resp = getattr(exc, "response", None) or {}
            err_info = resp.get("Error") or {}
            err_code = err_info.get("Code") or "unknown"
            http_status = (resp.get("ResponseMetadata") or {}).get("HTTPStatusCode") or "unknown"
            logger.error(
                "Object storage upload failed (exc=%s code=%s status=%s prefix=%s)",
                type(exc).__name__,
                err_code,
                http_status,
                self.key_prefix,
            )
            raise AttachmentSecurityError(
                f"Cloud attachment upload failed ({err_code})."
                if err_code != "unknown"
                else "Cloud attachment upload failed."
            ) from exc

    def get_bytes(self, storage_name):
        try:
            resp = self.client.get_object(Bucket=self.bucket, Key=self._object_key(storage_name))
            return resp["Body"].read()
        except AttachmentSecurityError:
            raise
        except Exception as exc:
            code = getattr(exc, "response", {}).get("Error", {}).get("Code") if hasattr(exc, "response") else None
            if code in ("NoSuchKey", "404") or type(exc).__name__ == "NoSuchKey":
                return None
            logger.error("Object storage download failed (%s)", type(exc).__name__)
            raise AttachmentSecurityError("Cloud attachment download failed.") from exc

    def exists(self, storage_name):
        try:
            self.client.head_object(Bucket=self.bucket, Key=self._object_key(storage_name))
            return True
        except Exception:
            return False

    def delete(self, storage_name):
        try:
            self.client.delete_object(Bucket=self.bucket, Key=self._object_key(storage_name))
        except Exception as exc:
            logger.warning("Object storage delete failed (%s)", type(exc).__name__)

    def list_prefix(self, prefix):
        clean_prefix = str(prefix or "").strip()
        if not clean_prefix or ".." in clean_prefix or "/" in clean_prefix or "\\" in clean_prefix:
            return []
        full_prefix = f"{self.key_prefix}/{clean_prefix}"
        try:
            resp = self.client.list_objects_v2(Bucket=self.bucket, Prefix=full_prefix)
            contents = resp.get("Contents") or []
            contents.sort(key=lambda item: item.get("LastModified") or "", reverse=True)
            strip_len = len(self.key_prefix) + 1
            return [item["Key"][strip_len:] for item in contents if item.get("Key")]
        except Exception as exc:
            logger.warning("Object storage list failed (%s)", type(exc).__name__)
            return []


def _build_storage(app, key_prefix, local_folder, allow_named_objects=False):
    backend = (app.config.get("STORAGE_BACKEND") or "local").strip().lower()
    if backend == "s3":
        return S3CompatibleAttachmentStorage(
            bucket=app.config.get("S3_BUCKET", ""),
            endpoint_url=app.config.get("S3_ENDPOINT_URL", ""),
            region=app.config.get("S3_REGION", "auto"),
            access_key=app.config.get("S3_ACCESS_KEY_ID", ""),
            secret_key=app.config.get("S3_SECRET_ACCESS_KEY", ""),
            key_prefix=key_prefix,
            allow_named_objects=allow_named_objects,
        )
    return LocalAttachmentStorage(local_folder, allow_named_objects=allow_named_objects)


def get_attachment_storage(app):
    """Resolve active chat attachment storage backend from Flask config."""
    configured = app.config.get("CHAT_UPLOAD_DIR")
    folder = Path(configured) if configured else Path(app.instance_path) / "chat_uploads"
    return _build_storage(app, "attachments", folder, allow_named_objects=False)


def get_avatar_storage(app):
    """Resolve user avatar storage backend (S3 prefix: avatars/)."""
    configured = app.config.get("AVATAR_UPLOAD_DIR")
    folder = Path(configured) if configured else Path(app.instance_path) / "avatars"
    return _build_storage(app, "avatars", folder, allow_named_objects=True)


def get_background_storage(app):
    """Resolve per-chat custom background storage backend (S3 prefix: backgrounds/)."""
    configured = app.config.get("CHAT_UPLOAD_DIR")
    base = Path(configured) if configured else Path(app.instance_path) / "chat_uploads"
    return _build_storage(app, "backgrounds", base / "backgrounds", allow_named_objects=True)


def bytes_to_stream(data):
    return BytesIO(data)


# ---------------------------------------------------------------------------
# Phase 5: Moments (Stories & Status) scoped AES-256-GCM helpers
# Keeps chat attachment AAD unchanged while preserving identical encryption.
# ---------------------------------------------------------------------------

def _build_moment_aad(owner_id, storage_name):
    return f"vaynora-moment|owner:{int(owner_id)}|name:{storage_name}".encode("utf-8")


def encrypt_moment_bytes(payload, owner_id, storage_name, app_config):
    """Encrypt Moment media bytes with AES-256-GCM using moment-scoped AAD."""
    key_ring = get_active_key_ring(app_config)
    key_version = key_ring.active_version
    key = key_ring.get_key(key_version)
    if key is None:
        raise KeyManagementError("Active encryption key version is missing.")

    ver_bytes = key_version.encode("utf-8")
    if len(ver_bytes) > 64:
        raise KeyManagementError("Key version identifier is too long.")

    nonce = os.urandom(NONCE_BYTES)
    aad = _build_moment_aad(owner_id, storage_name)
    ciphertext = AESGCM(key).encrypt(nonce, payload, aad)
    return ENCRYPTED_HEADER_MAGIC + bytes([len(ver_bytes)]) + ver_bytes + nonce + ciphertext


def decrypt_moment_bytes(stored_bytes, owner_id, storage_name, app_config):
    """Decrypt Moment media bytes. Always fails closed if missing header or invalid tag."""
    if not stored_bytes or not stored_bytes.startswith(ENCRYPTED_HEADER_MAGIC):
        raise AttachmentSecurityError("Moment media is missing valid encryption header.")

    offset = len(ENCRYPTED_HEADER_MAGIC)
    if len(stored_bytes) < offset + 1 + NONCE_BYTES + 16:
        raise AttachmentSecurityError("Encrypted moment file is corrupted.")

    ver_len = stored_bytes[offset]
    offset += 1
    if len(stored_bytes) < offset + ver_len + NONCE_BYTES + 16:
        raise AttachmentSecurityError("Encrypted moment header is truncated.")

    key_version = stored_bytes[offset:offset + ver_len].decode("utf-8", errors="strict")
    offset += ver_len
    nonce = stored_bytes[offset:offset + NONCE_BYTES]
    ciphertext = stored_bytes[offset + NONCE_BYTES:]

    key_ring = get_active_key_ring(app_config)
    key = key_ring.get_key(key_version)
    if key is None:
        raise AttachmentSecurityError("Required encryption key version is unavailable.")

    aad = _build_moment_aad(owner_id, storage_name)
    try:
        return AESGCM(key).decrypt(nonce, ciphertext, aad)
    except InvalidTag as exc:
        raise AttachmentSecurityError("Moment media integrity check failed.") from exc


def get_moment_storage(app):
    """Resolve encrypted Moment media storage backend (S3 prefix: moments/)."""
    configured = app.config.get("MOMENT_UPLOAD_DIR")
    folder = Path(configured) if configured else Path(app.instance_path) / "moment_uploads"
    return _build_storage(app, "moments", folder, allow_named_objects=False)
