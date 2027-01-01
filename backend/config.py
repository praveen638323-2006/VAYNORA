import os
from datetime import timedelta
from dotenv import load_dotenv

load_dotenv()

_WEAK_DEV_SECRETS = {
    "vaynora-dev-secret",
    "vaynora-jwt-dev-secret",
    "dev-secret",
    "changeme",
    "",
}


def _parse_bool(value, default=False):
    if value is None:
        return default
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(value):
    raw = value or "http://localhost:5173,http://127.0.0.1:5173"
    origins = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return origins or ["http://localhost:5173", "http://127.0.0.1:5173"]


def normalize_database_url(raw_url):
    """Normalize Heroku postgres:// and postgresql:// URLs to SQLAlchemy psycopg v3."""
    if not raw_url:
        return raw_url
    url = str(raw_url).strip()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


class Config:
    FLASK_ENV = os.getenv("FLASK_ENV", "development").strip().lower()
    IS_PRODUCTION = FLASK_ENV == "production"
    DEBUG = False if IS_PRODUCTION else _parse_bool(os.getenv("FLASK_DEBUG"), default=False)
    TESTING = False

    SECRET_KEY = os.getenv("SECRET_KEY", "vaynora-dev-secret")
    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "vaynora-jwt-dev-secret")

    SQLALCHEMY_DATABASE_URI = normalize_database_url(os.getenv("DATABASE_URL"))
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ENGINE_OPTIONS = {
        "pool_pre_ping": True,
        "pool_recycle": max(60, int(os.getenv("DB_POOL_RECYCLE", "300"))),
        "pool_size": max(1, int(os.getenv("DB_POOL_SIZE", "5"))),
        "max_overflow": max(0, int(os.getenv("DB_MAX_OVERFLOW", "5"))),
        "pool_timeout": max(5, int(os.getenv("DB_POOL_TIMEOUT", "10"))),
    }
    DB_CONNECT_TIMEOUT = max(3, int(os.getenv("DB_CONNECT_TIMEOUT", "10")))
    JWT_REVOCATION_CACHE_TTL_SECONDS = max(
        0.0, float(os.getenv("JWT_REVOCATION_CACHE_TTL_SECONDS", "5.0"))
    )

    # Explicit JWT & session security defaults
    JWT_TOKEN_LOCATION = ["headers"]
    JWT_HEADER_NAME = "Authorization"
    JWT_HEADER_TYPE = "Bearer"
    JWT_ALGORITHM = "HS256"
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(
        minutes=max(5, int(os.getenv("JWT_ACCESS_TOKEN_MINUTES", "15")))
    )
    JWT_REFRESH_TOKEN_EXPIRES = timedelta(
        days=max(1, int(os.getenv("JWT_REFRESH_TOKEN_DAYS", "14")))
    )
    JWT_DECODE_LEEWAY = 10

    REFRESH_COOKIE_NAME = "vaynora_refresh_token"
    CSRF_COOKIE_NAME = "vaynora_csrf_token"
        # Firebase Phone Authentication
    FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "").strip()
    FIREBASE_SERVICE_ACCOUNT_JSON = os.getenv(
        "FIREBASE_SERVICE_ACCOUNT_JSON", ""
    ).strip()

    # Development / automated-test OTP mode (ALWAYS false and rejected in production)
    AUTH_TEST_MODE = _parse_bool(os.getenv("AUTH_TEST_MODE"), default=False)
    EMAIL_OTP_EXPIRY_SECONDS = max(60, int(os.getenv("EMAIL_OTP_EXPIRY_SECONDS", "300")))
    EMAIL_OTP_MAX_ATTEMPTS = max(1, int(os.getenv("EMAIL_OTP_MAX_ATTEMPTS", "5")))
    EMAIL_OTP_RESEND_COOLDOWN_SECONDS = max(
        0, int(os.getenv("EMAIL_OTP_RESEND_COOLDOWN_SECONDS", "60"))
    )
    EMAIL_OTP_TEST_CODE = os.getenv("EMAIL_OTP_TEST_CODE", "").strip()

    # Authentication rate-limiting & brute-force protection
    AUTH_RATE_LIMIT_ENABLED = _parse_bool(os.getenv("AUTH_RATE_LIMIT_ENABLED"), default=True)
    AUTH_LOGIN_MAX_FAILURES = max(3, int(os.getenv("AUTH_LOGIN_MAX_FAILURES", "5")))
    AUTH_LOGIN_WINDOW_SECONDS = max(60, int(os.getenv("AUTH_LOGIN_WINDOW_SECONDS", "300")))
    AUTH_LOCKOUT_SECONDS = max(30, int(os.getenv("AUTH_LOCKOUT_SECONDS", "300")))
    AUTH_REGISTER_MAX_ATTEMPTS = max(
        5, int(os.getenv("AUTH_REGISTER_MAX_ATTEMPTS", "30" if IS_PRODUCTION else "200"))
    )
    AUTH_REFRESH_MAX_ATTEMPTS = max(
        5, int(os.getenv("AUTH_REFRESH_MAX_ATTEMPTS", "40" if IS_PRODUCTION else "200"))
    )

    # CORS allowed frontend origins
    CORS_ORIGINS = _parse_origins(os.getenv("CORS_ORIGINS"))

    # Redis (Shared Socket.IO message queue, presence, typing & rate limits)
    REDIS_URL = os.getenv("REDIS_URL", "").strip()
    REDIS_CONNECT_TIMEOUT = float(os.getenv("REDIS_CONNECT_TIMEOUT", "2.0"))
    REDIS_SOCKET_TIMEOUT = float(os.getenv("REDIS_SOCKET_TIMEOUT", "2.0"))
    REDIS_KEY_PREFIX = os.getenv("REDIS_KEY_PREFIX", "vaynora").strip() or "vaynora"
    REDIS_SSL_CERT_REQS = os.getenv("REDIS_SSL_CERT_REQS", "").strip().lower()
    REDIS_SSL_CA_CERTS = os.getenv("REDIS_SSL_CA_CERTS", "").strip()

    # Attachment Storage Backend ("local" or "s3" for Cloudflare R2 / AWS S3)
    STORAGE_BACKEND = os.getenv("STORAGE_BACKEND", "local").strip().lower()
    S3_BUCKET = os.getenv("S3_BUCKET", "").strip()
    S3_ENDPOINT_URL = os.getenv("S3_ENDPOINT_URL", "").strip()
    S3_REGION = os.getenv("S3_REGION", "auto").strip()
    S3_ACCESS_KEY_ID = os.getenv("S3_ACCESS_KEY_ID", "").strip()
    S3_SECRET_ACCESS_KEY = os.getenv("S3_SECRET_ACCESS_KEY", "").strip()

    # Phase 5: Moments (Stories & Status) configurable limits
    MOMENT_EXPIRY_HOURS = max(1, int(os.getenv("MOMENT_EXPIRY_HOURS", "24")))
    MOMENT_MAX_IMAGE_BYTES = max(1024, int(os.getenv("MOMENT_MAX_IMAGE_BYTES", str(10 * 1024 * 1024))))
    MOMENT_MAX_VIDEO_BYTES = max(1024, int(os.getenv("MOMENT_MAX_VIDEO_BYTES", str(50 * 1024 * 1024))))
    MOMENT_MAX_VIDEO_SECONDS = max(5, int(os.getenv("MOMENT_MAX_VIDEO_SECONDS", "60")))
    MOMENT_UPLOAD_DIR = os.getenv("MOMENT_UPLOAD_DIR", "").strip()
    MOMENT_CLEANUP_ENABLED = _parse_bool(os.getenv("MOMENT_CLEANUP_ENABLED"), default=True)
    MOMENT_CLEANUP_INTERVAL_SECONDS = max(60, int(os.getenv("MOMENT_CLEANUP_INTERVAL_SECONDS", "300")))

    # Global Music Library (Metadata & Authorized Preview References Only)
    MUSIC_LIBRARY_ENABLED = _parse_bool(os.getenv("MUSIC_LIBRARY_ENABLED"), default=True)
    MUSIC_DEFAULT_REGION = os.getenv("MUSIC_DEFAULT_REGION", "IN").strip().upper() or "IN"
    MUSIC_SYNC_ENABLED = _parse_bool(os.getenv("MUSIC_SYNC_ENABLED"), default=False)
    MUSIC_SYNC_INTERVAL_SECONDS = max(300, int(os.getenv("MUSIC_SYNC_INTERVAL_SECONDS", "21600")))
    MUSIC_EMBED_LICENSE_CONFIRMED = _parse_bool(os.getenv("MUSIC_EMBED_LICENSE_CONFIRMED"), default=False)
    # Optional authorized movie-cast metadata provider (Actor/Actress -> Movie -> Soundtrack)
    TMDB_API_KEY = os.getenv("TMDB_API_KEY", "").strip()

    # Transport Security (HTTPS / WSS / Reverse Proxy / Cookies)
    ENFORCE_HTTPS = _parse_bool(os.getenv("ENFORCE_HTTPS"), default=IS_PRODUCTION)
    ENFORCE_WSS = _parse_bool(os.getenv("ENFORCE_WSS"), default=IS_PRODUCTION)
    SOCKET_REQUIRE_ORIGIN = _parse_bool(
        os.getenv("SOCKET_REQUIRE_ORIGIN"), default=IS_PRODUCTION
    )
    TRUST_PROXY_HOPS = int(os.getenv("TRUST_PROXY_HOPS", "1" if IS_PRODUCTION else "0"))
    HSTS_MAX_AGE = max(300, int(os.getenv("HSTS_MAX_AGE", "31536000")))
    PREFERRED_URL_SCHEME = "https" if IS_PRODUCTION else "http"

    COOKIE_SAMESITE = (
        os.getenv("COOKIE_SAMESITE", "None" if IS_PRODUCTION else "Lax").strip().capitalize()
    )
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = COOKIE_SAMESITE
    SESSION_COOKIE_SECURE = IS_PRODUCTION
    REMEMBER_COOKIE_HTTPONLY = True
    REMEMBER_COOKIE_SAMESITE = COOKIE_SAMESITE
    REMEMBER_COOKIE_SECURE = IS_PRODUCTION
    JWT_COOKIE_SECURE = IS_PRODUCTION
    JWT_COOKIE_SAMESITE = COOKIE_SAMESITE
    JWT_COOKIE_CSRF_PROTECT = True

    # PostgreSQL TLS configuration (never disable certificate verification in production)
    DB_SSL_MODE = os.getenv("DB_SSL_MODE", "").strip().lower()
    DB_SSL_ROOT_CERT = os.getenv("DB_SSL_ROOT_CERT", "").strip()
    DB_SSL_ROOT_CERT_PEM = os.getenv("DB_SSL_ROOT_CERT_PEM", "").strip()
    DB_SSL_CERT = os.getenv("DB_SSL_CERT", "").strip()
    DB_SSL_KEY = os.getenv("DB_SSL_KEY", "").strip()

    # Application-Level Message Encryption Key Configuration (AES-256-GCM)
    KEY_PROVIDER = os.getenv("KEY_PROVIDER", "env").strip().lower()
    MESSAGE_ACTIVE_KEY_VERSION = os.getenv("MESSAGE_ACTIVE_KEY_VERSION", "").strip()
    MESSAGE_ENCRYPTION_KEYS = os.getenv("MESSAGE_ENCRYPTION_KEYS", "").strip()

    # Backup Encryption Key Configuration (kept separate from message keys & backup storage)
    BACKUP_ACTIVE_KEY_VERSION = os.getenv("BACKUP_ACTIVE_KEY_VERSION", "").strip()
    BACKUP_ENCRYPTION_KEYS = os.getenv("BACKUP_ENCRYPTION_KEYS", "").strip()
    BACKUP_RETENTION_COUNT = max(1, int(os.getenv("BACKUP_RETENTION_COUNT", "14")))

    @classmethod
    def validate_production(cls, app_config):
        """Ensure required secrets, database URL, transport TLS, and encryption keys are safely configured in production."""
        from services.key_manager import validate_key_configuration
        from services.transport_security import validate_production_transport

        if not app_config.get("IS_PRODUCTION"):
            return

        if app_config.get("DEBUG"):
            raise RuntimeError("DEBUG mode cannot be enabled in production.")

        if app_config.get("AUTH_TEST_MODE"):
            raise RuntimeError("AUTH_TEST_MODE cannot be enabled in production.")

        if (app_config.get("EMAIL_OTP_TEST_CODE") or "").strip():
            raise RuntimeError("EMAIL_OTP_TEST_CODE cannot be set in production.")

        for key in ("SECRET_KEY", "JWT_SECRET_KEY"):
            val = (app_config.get(key) or "").strip()
            if val in _WEAK_DEV_SECRETS or len(val) < 32:
                raise RuntimeError(
                    f"Production requires a strong {key} (at least 32 characters)."
                )

        db_uri = (app_config.get("SQLALCHEMY_DATABASE_URI") or "").strip()
        if not db_uri:
            raise RuntimeError("Production requires DATABASE_URL to be set.")
        if db_uri.lower().startswith("sqlite"):
            raise RuntimeError("Production cannot use SQLite; configure PostgreSQL DATABASE_URL.")

        storage_backend = (app_config.get("STORAGE_BACKEND") or "local").strip().lower()
        if storage_backend == "local":
            raise RuntimeError(
                "Production cannot use STORAGE_BACKEND=local because dyno filesystems are ephemeral. "
                "Configure STORAGE_BACKEND=s3 with a private S3/Cloudflare R2 bucket."
            )

        validate_key_configuration(app_config)
        validate_production_transport(app_config)

        samesite = str(app_config.get("JWT_COOKIE_SAMESITE", "Lax")).strip().capitalize()
        if samesite not in {"Lax", "Strict", "None"}:
            raise RuntimeError(
                f"Invalid JWT_COOKIE_SAMESITE '{samesite}'; expected Lax, Strict, or None."
            )
        if samesite == "None" and not (
            app_config.get("SESSION_COOKIE_SECURE", True)
            and app_config.get("JWT_COOKIE_SECURE", True)
        ):
            raise RuntimeError("SameSite=None cookies require Secure=True in production.")

        from services.redis_service import validate_redis_tls_config
        validate_redis_tls_config(app_config)
