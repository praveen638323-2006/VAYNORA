"""Development- and test-only Email OTP adapter (never sends real emails).

Strictly disabled unless AUTH_TEST_MODE=True and IS_PRODUCTION=False.
Stores only SHA-256 hashes of OTP codes with expiry, attempt limits, and single-use checks.
"""
import hashlib
import hmac
import re
import secrets
import threading
import time

_CODE_RE = re.compile(r"^\d{6}$")

_lock = threading.RLock()
_otp_store = {}
_mock_outbox = []


def is_email_otp_test_mode_enabled(app_config):
    """Return True strictly when in non-production AUTH_TEST_MODE."""
    if not app_config:
        return False
    if app_config.get("IS_PRODUCTION"):
        return False
    return bool(app_config.get("AUTH_TEST_MODE"))


def _require_test_mode(app_config):
    if not is_email_otp_test_mode_enabled(app_config):
        raise RuntimeError("Email OTP test adapter is disabled outside AUTH_TEST_MODE.")


def _hash_otp(email, code, salt):
    payload = f"{email}|{salt}|{code}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def reset_email_otp_test_state():
    """Clear in-memory OTP records and mocked outbox (for tests/teardown)."""
    with _lock:
        _otp_store.clear()
        _mock_outbox.clear()


def get_mock_email_outbox():
    """Return a shallow copy of mocked email deliveries (test-only helper)."""
    with _lock:
        return list(_mock_outbox)


def request_email_otp(email, app_config):
    """Generate and store a hashed single-use OTP in memory; deliver only to mock outbox."""
    _require_test_mode(app_config)

    normalized_email = str(email or "").strip().lower()
    if not normalized_email:
        raise ValueError("Valid email address is required.")

    configured_code = str(app_config.get("EMAIL_OTP_TEST_CODE") or "").strip()
    if configured_code:
        if not _CODE_RE.match(configured_code):
            raise ValueError("EMAIL_OTP_TEST_CODE must be a 6-digit numeric string.")
        code = configured_code
    else:
        code = f"{secrets.randbelow(1_000_000):06d}"

    expiry_seconds = max(60, int(app_config.get("EMAIL_OTP_EXPIRY_SECONDS", 300)))
    max_attempts = max(1, int(app_config.get("EMAIL_OTP_MAX_ATTEMPTS", 5)))
    cooldown_seconds = max(0, int(app_config.get("EMAIL_OTP_RESEND_COOLDOWN_SECONDS", 60)))
    now = time.monotonic()

    with _lock:
        existing = _otp_store.get(normalized_email)
        if existing and cooldown_seconds > 0 and now < existing.get("resend_available_at", 0):
            retry_after = max(1, int(existing["resend_available_at"] - now) + 1)
            return {
                "queued": False,
                "cooldown": True,
                "retry_after": retry_after,
            }

        salt = secrets.token_hex(16)
        otp_hash = _hash_otp(normalized_email, code, salt)
        _otp_store[normalized_email] = {
            "otp_hash": otp_hash,
            "salt": salt,
            "expires_at": now + expiry_seconds,
            "resend_available_at": now + cooldown_seconds,
            "attempts": 0,
            "max_attempts": max_attempts,
            "used": False,
        }
        _mock_outbox.append({
            "to": normalized_email,
            "code": code,
            "expires_in_seconds": expiry_seconds,
            "provider": "mock-email-test-adapter",
        })

    return {
        "queued": True,
        "cooldown": False,
        "expires_in_seconds": expiry_seconds,
        "resend_cooldown_seconds": cooldown_seconds,
    }


def verify_email_otp(email, code, app_config):
    """Verify a single-use hashed OTP enforcing expiry, attempt limits, and replay protection."""
    _require_test_mode(app_config)

    normalized_email = str(email or "").strip().lower()
    candidate = str(code or "").strip()
    if not normalized_email or not _CODE_RE.match(candidate):
        return False, "invalid", 400

    now = time.monotonic()
    with _lock:
        record = _otp_store.get(normalized_email)
        if not record:
            return False, "invalid", 400
        if record["used"]:
            return False, "used", 400
        if now >= record["expires_at"]:
            record["used"] = True
            return False, "expired", 400
        if record["attempts"] >= record["max_attempts"]:
            return False, "too_many_attempts", 429

        record["attempts"] += 1
        expected_hash = record["otp_hash"]
        actual_hash = _hash_otp(normalized_email, candidate, record["salt"])
        if not hmac.compare_digest(expected_hash, actual_hash):
            if record["attempts"] >= record["max_attempts"]:
                return False, "too_many_attempts", 429
            return False, "invalid", 400

        record["used"] = True
        return True, "verified", 200
