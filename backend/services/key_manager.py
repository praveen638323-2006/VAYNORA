import base64
import binascii
import json
import re

from flask import current_app, has_app_context

EXPECTED_KEY_BYTES = 32
_KEY_VERSION_PATTERN = re.compile(r"^[a-zA-Z0-9._-]{1,32}$")
SUPPORTED_KEY_PROVIDERS = ("env", "kms")


class KeyManagementError(RuntimeError):
    """Base error for key management failures (never includes raw key material)."""


class MissingKeyError(KeyManagementError):
    """Raised when required encryption key configuration is absent."""


class InvalidKeyError(KeyManagementError):
    """Raised when configured key format, version, or length is invalid."""


class UnknownKeyVersionError(KeyManagementError):
    """Raised when a requested key version is not present in the configured keyring."""


def _validate_version_id(version):
    if not isinstance(version, str):
        raise InvalidKeyError("Key version identifier must be text.")
    cleaned = version.strip()
    if not _KEY_VERSION_PATTERN.match(cleaned):
        raise InvalidKeyError("Invalid key version identifier format.")
    return cleaned


def _decode_key_material(raw_key):
    if not isinstance(raw_key, str) or not raw_key.strip():
        raise InvalidKeyError("Encryption key value must be a non-empty base64 string.")
    try:
        decoded = base64.b64decode(raw_key.strip(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise InvalidKeyError("Encryption key is not valid base64.") from exc

    if len(decoded) != EXPECTED_KEY_BYTES:
        raise InvalidKeyError(
            f"Encryption key must be exactly {EXPECTED_KEY_BYTES} bytes (256 bits)."
        )
    return decoded


class KeyRing:
    """Versioned in-memory AES-256 keyring isolated from database storage."""

    def __init__(self, keys_by_version, active_version, provider_name="env"):
        if not isinstance(keys_by_version, dict) or not keys_by_version:
            raise MissingKeyError("No encryption keys configured in keyring.")

        validated_keys = {}
        for ver, raw_bytes in keys_by_version.items():
            clean_ver = _validate_version_id(ver)
            if not isinstance(raw_bytes, (bytes, bytearray)) or len(raw_bytes) != EXPECTED_KEY_BYTES:
                raise InvalidKeyError(
                    f"Encryption key for version '{clean_ver}' must be {EXPECTED_KEY_BYTES} bytes."
                )
            validated_keys[clean_ver] = bytes(raw_bytes)

        clean_active = _validate_version_id(active_version)
        if clean_active not in validated_keys:
            raise UnknownKeyVersionError(
                f"Active key version '{clean_active}' is not present in configured keys."
            )

        self._keys = validated_keys
        self._active_version = clean_active
        self.provider_name = provider_name

    @property
    def active_version(self):
        return self._active_version

    def get_key(self, version):
        clean_ver = _validate_version_id(version)
        key = self._keys.get(clean_ver)
        if key is None:
            raise UnknownKeyVersionError(
                f"Unknown encryption key version '{clean_ver}'."
            )
        return key

    def get_active_key(self):
        return self._active_version, self._keys[self._active_version]

    def has_version(self, version):
        try:
            clean_ver = _validate_version_id(version)
        except InvalidKeyError:
            return False
        return clean_ver in self._keys

    def list_versions(self):
        return sorted(self._keys.keys())

    def summary(self):
        """Return safe non-secret metadata only."""
        return {
            "provider": self.provider_name,
            "active_key_version": self._active_version,
            "configured_versions": self.list_versions(),
        }

    def __repr__(self):
        return f"<KeyRing provider={self.provider_name} active={self._active_version} versions={len(self._keys)}>"


class BaseKeyProvider:
    """Abstract interface allowing environment or KMS key backends."""

    provider_name = "base"

    def load_key_ring(self, config):
        raise NotImplementedError


class EnvKeyProvider(BaseKeyProvider):
    """Loads versioned 256-bit keys strictly from environment/app configuration."""

    provider_name = "env"

    def load_key_ring(self, config):
        raw_keys = config.get("MESSAGE_ENCRYPTION_KEYS")
        active_version = config.get("MESSAGE_ACTIVE_KEY_VERSION")

        if isinstance(raw_keys, str):
            raw_keys_str = raw_keys.strip()
            if not raw_keys_str:
                raw_keys = None
            else:
                try:
                    raw_keys = json.loads(raw_keys_str)
                except ValueError as exc:
                    raise InvalidKeyError(
                        "MESSAGE_ENCRYPTION_KEYS must be valid JSON mapping versions to base64 keys."
                    ) from exc

        if raw_keys is None:
            raise MissingKeyError("MESSAGE_ENCRYPTION_KEYS is not configured.")

        if not isinstance(raw_keys, dict) or not raw_keys:
            raise InvalidKeyError("MESSAGE_ENCRYPTION_KEYS must be a non-empty JSON object.")

        if not isinstance(active_version, str) or not active_version.strip():
            raise MissingKeyError("MESSAGE_ACTIVE_KEY_VERSION is not configured.")

        decoded_map = {}
        for version, b64_val in raw_keys.items():
            clean_ver = _validate_version_id(version)
            decoded_map[clean_ver] = _decode_key_material(b64_val)

        return KeyRing(decoded_map, active_version.strip(), provider_name=self.provider_name)


class KmsKeyProvider(BaseKeyProvider):
    """
    Production KMS boundary contract (AWS KMS / GCP KMS / HashiCorp Vault).
    Fails closed unless wired to an authenticated external KMS SDK/envelope client.
    """

    provider_name = "kms"

    def load_key_ring(self, config):
        raise MissingKeyError(
            "KMS key provider selected, but no external KMS adapter is configured in this runtime."
        )


def _select_provider(provider_name):
    normalized = (provider_name or "env").strip().lower()
    if normalized == "env":
        return EnvKeyProvider()
    if normalized == "kms":
        return KmsKeyProvider()
    raise InvalidKeyError(f"Unsupported KEY_PROVIDER '{normalized}'.")


def build_key_ring_from_dict(keys_by_version_b64, active_version, provider_name="env"):
    """Helper for programmatic keyring construction from base64 key strings."""
    if not isinstance(keys_by_version_b64, dict) or not keys_by_version_b64:
        raise MissingKeyError("Encryption key mapping must be a non-empty dictionary.")
    decoded_map = {
        _validate_version_id(ver): _decode_key_material(b64_val)
        for ver, b64_val in keys_by_version_b64.items()
    }
    return KeyRing(decoded_map, active_version, provider_name=provider_name)


def validate_key_configuration(app_config):
    """
    Validate key configuration at startup.
    - In production (`IS_PRODUCTION=True`): always fails closed if missing or invalid.
    - In development/testing: if any key setting is present, validates it strictly;
      never auto-generates keys on startup.
    """
    provider_name = (app_config.get("KEY_PROVIDER") or "env").strip().lower()
    provider = _select_provider(provider_name)

    has_keys = bool(
        isinstance(app_config.get("MESSAGE_ENCRYPTION_KEYS"), dict)
        or (isinstance(app_config.get("MESSAGE_ENCRYPTION_KEYS"), str)
            and app_config.get("MESSAGE_ENCRYPTION_KEYS").strip())
    )
    has_active = bool(
        isinstance(app_config.get("MESSAGE_ACTIVE_KEY_VERSION"), str)
        and app_config.get("MESSAGE_ACTIVE_KEY_VERSION").strip()
    )

    if app_config.get("IS_PRODUCTION"):
        return provider.load_key_ring(app_config)

    if has_keys or has_active or provider_name == "kms":
        return provider.load_key_ring(app_config)

    return None


def get_active_key_ring(config_override=None):
    """Resolve the configured KeyRing from explicit config or Flask current_app."""
    if config_override is not None:
        provider = _select_provider(config_override.get("KEY_PROVIDER", "env"))
        return provider.load_key_ring(config_override)

    if has_app_context():
        provider = _select_provider(current_app.config.get("KEY_PROVIDER", "env"))
        return provider.load_key_ring(current_app.config)

    raise MissingKeyError("No application context or keyring configuration provided.")


def get_key_ring_summary(key_ring=None):
    """Return non-sensitive metadata about the active keyring."""
    ring = key_ring if key_ring is not None else get_active_key_ring()
    return ring.summary()
