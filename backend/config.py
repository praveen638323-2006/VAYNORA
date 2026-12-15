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


class Config:
    FLASK_ENV = os.getenv("FLASK_ENV", "development").strip().lower()
    IS_PRODUCTION = FLASK_ENV == "production"
    DEBUG = False if IS_PRODUCTION else _parse_bool(os.getenv("FLASK_DEBUG"), default=False)
    TESTING = False

    SECRET_KEY = os.getenv("SECRET_KEY", "vaynora-dev-secret")
    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "vaynora-jwt-dev-secret")

    SQLALCHEMY_DATABASE_URI = os.getenv("DATABASE_URL")
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ENGINE_OPTIONS = {
        "pool_pre_ping": True,
        "pool_recycle": 300,
    }

    # Explicit JWT security defaults
    JWT_TOKEN_LOCATION = ["headers"]
    JWT_HEADER_NAME = "Authorization"
    JWT_HEADER_TYPE = "Bearer"
    JWT_ALGORITHM = "HS256"
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(
        minutes=max(5, int(os.getenv("JWT_ACCESS_TOKEN_MINUTES", "60")))
    )
    JWT_DECODE_LEEWAY = 10

    # CORS allowed frontend origins
    CORS_ORIGINS = _parse_origins(os.getenv("CORS_ORIGINS"))

    @classmethod
    def validate_production(cls, app_config):
        """Ensure required secrets and database URL are safely configured in production."""
        if not app_config.get("IS_PRODUCTION"):
            return

        if app_config.get("DEBUG"):
            raise RuntimeError("DEBUG mode cannot be enabled in production.")

        for key in ("SECRET_KEY", "JWT_SECRET_KEY"):
            val = (app_config.get(key) or "").strip()
            if val in _WEAK_DEV_SECRETS or len(val) < 32:
                raise RuntimeError(
                    f"Production requires a strong {key} (at least 32 characters)."
                )

        if not app_config.get("SQLALCHEMY_DATABASE_URI"):
            raise RuntimeError("Production requires DATABASE_URL to be set.")
