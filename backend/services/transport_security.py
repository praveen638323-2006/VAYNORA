import hashlib
import os
import tempfile
from urllib.parse import parse_qs, urlparse

from flask import jsonify, redirect, request
from werkzeug.middleware.proxy_fix import ProxyFix

SECURE_DB_SSLMODES = frozenset({"verify-full", "verify-ca"})
INSECURE_DB_SSLMODES = frozenset({"disable", "allow", "prefer", "require"})
SAFE_REDIRECT_METHODS = frozenset({"GET", "HEAD"})
_MATERIALIZED_CA_CACHE = {}


def _materialize_pem_env_cert(pem_text, label="DB_SSL_ROOT_CERT_PEM"):
    """Write a PEM CA certificate provided via env var to a restricted temp file once."""
    cleaned = (pem_text or "").strip()
    if not cleaned:
        return ""
    if "BEGIN CERTIFICATE" not in cleaned or "END CERTIFICATE" not in cleaned:
        raise TransportSecurityError(
            f"Invalid PEM certificate provided in {label}."
        )
    digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:16]
    cached = _MATERIALIZED_CA_CACHE.get(digest)
    if cached and os.path.isfile(cached):
        return cached

    fd, temp_path = tempfile.mkstemp(prefix="vaynora_db_ca_", suffix=".pem")
    try:
        os.write(fd, (cleaned + "\n").encode("utf-8"))
    finally:
        os.close(fd)
    try:
        os.chmod(temp_path, 0o600)
    except OSError:
        pass
    _MATERIALIZED_CA_CACHE[digest] = temp_path
    return temp_path


class TransportSecurityError(RuntimeError):
    """Raised when transport, origin, or PostgreSQL TLS security validation fails."""


def normalize_origin(origin):
    """Normalize an HTTP/WS origin string to scheme://host[:port] or return None if invalid."""
    if not isinstance(origin, str):
        return None
    raw = origin.strip().rstrip("/")
    if not raw or raw == "*":
        return raw if raw == "*" else None

    parsed = urlparse(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment or parsed.params:
        return None

    return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"


def validate_cors_origins(origins, is_production=False):
    """Validate configured CORS/Socket.IO origins, enforcing HTTPS and no wildcards in production."""
    if not isinstance(origins, (list, tuple)) or not origins:
        raise TransportSecurityError("CORS_ORIGINS must contain at least one explicit origin.")

    validated = []
    for raw_origin in origins:
        if isinstance(raw_origin, str) and raw_origin.strip() == "*":
            if is_production:
                raise TransportSecurityError(
                    "Wildcard '*' CORS_ORIGINS is forbidden in production."
                )
            validated.append("*")
            continue

        normalized = normalize_origin(raw_origin)
        if not normalized:
            raise TransportSecurityError(f"Invalid CORS origin configured: {raw_origin!r}")

        if is_production and not normalized.startswith("https://"):
            raise TransportSecurityError(
                f"Production CORS origins must use HTTPS (got {normalized})."
            )

        if normalized not in validated:
            validated.append(normalized)

    return validated


def is_socket_origin_allowed(origin, allowed_origins, require_origin=False):
    """Validate an incoming Socket.IO handshake Origin header against allowed origins."""
    if not origin:
        return not require_origin

    normalized = normalize_origin(origin)
    if not normalized or normalized == "*":
        return False

    normalized_allowed = set()
    for item in allowed_origins or []:
        if item == "*":
            return True
        norm_item = normalize_origin(item)
        if norm_item:
            normalized_allowed.add(norm_item)

    return normalized in normalized_allowed


def resolve_database_tls_settings(app_config):
    """Extract and validate PostgreSQL TLS configuration from DATABASE_URL and DB_SSL_* settings."""
    db_uri = (app_config.get("SQLALCHEMY_DATABASE_URI") or "").strip()
    is_production = bool(app_config.get("IS_PRODUCTION"))

    parsed = urlparse(db_uri) if db_uri else None
    scheme = (parsed.scheme or "").lower() if parsed else ""
    is_postgres = scheme.startswith("postgres")

    if is_production and not db_uri:
        raise TransportSecurityError("Production requires DATABASE_URL to be set.")

    if is_production and not is_postgres:
        raise TransportSecurityError(
            "Production requires a PostgreSQL DATABASE_URL with TLS certificate verification."
        )

    if not is_postgres:
        return {"is_postgres": False, "connect_args": {}}

    query_params = parse_qs(parsed.query)
    url_sslmode = (query_params.get("sslmode", [None])[0] or "").strip().lower()
    env_sslmode = (app_config.get("DB_SSL_MODE") or "").strip().lower()

    if url_sslmode and env_sslmode and url_sslmode != env_sslmode:
        raise TransportSecurityError(
            f"Conflicting PostgreSQL sslmode configuration: URL={url_sslmode} vs DB_SSL_MODE={env_sslmode}."
        )

    effective_sslmode = env_sslmode or url_sslmode
    if not effective_sslmode and is_production:
        raise TransportSecurityError(
            "Production PostgreSQL connections require sslmode='verify-full' or 'verify-ca' "
            "for certificate verification. On Heroku, set DB_SSL_MODE=verify-full and "
            "DB_SSL_ROOT_CERT=system (or provide DB_SSL_ROOT_CERT_PEM)."
        )

    if is_production and effective_sslmode not in SECURE_DB_SSLMODES:
        raise TransportSecurityError(
            f"Insecure PostgreSQL sslmode '{effective_sslmode}' rejected in production; use 'verify-full' or 'verify-ca'."
        )

    url_rootcert = (query_params.get("sslrootcert", [None])[0] or "").strip()
    env_rootcert = (app_config.get("DB_SSL_ROOT_CERT") or "").strip()
    env_rootcert_pem = (app_config.get("DB_SSL_ROOT_CERT_PEM") or "").strip()
    if not env_rootcert and not url_rootcert and env_rootcert_pem:
        env_rootcert = _materialize_pem_env_cert(env_rootcert_pem)
    effective_rootcert = env_rootcert or url_rootcert

    url_cert = (query_params.get("sslcert", [None])[0] or "").strip()
    env_cert = (app_config.get("DB_SSL_CERT") or "").strip()
    effective_cert = env_cert or url_cert

    url_key = (query_params.get("sslkey", [None])[0] or "").strip()
    env_key = (app_config.get("DB_SSL_KEY") or "").strip()
    effective_key = env_key or url_key

    for label, path_val in (
        ("DB_SSL_ROOT_CERT", effective_rootcert),
        ("DB_SSL_CERT", effective_cert),
        ("DB_SSL_KEY", effective_key),
    ):
        if path_val and path_val.lower() != "system" and not os.path.isfile(path_val):
            raise TransportSecurityError(
                f"Configured TLS certificate/key file for {label} was not found."
            )

    connect_args = {}
    if effective_sslmode:
        connect_args["sslmode"] = effective_sslmode
    if effective_rootcert:
        connect_args["sslrootcert"] = effective_rootcert
    if effective_cert:
        connect_args["sslcert"] = effective_cert
    if effective_key:
        connect_args["sslkey"] = effective_key

    return {
        "is_postgres": True,
        "sslmode": effective_sslmode or None,
        "connect_args": connect_args,
    }


def build_sqlalchemy_engine_options(app_config):
    """Merge safe SQLAlchemy engine options with validated PostgreSQL TLS connect_args."""
    base_options = dict(app_config.get("SQLALCHEMY_ENGINE_OPTIONS") or {})
    tls_info = resolve_database_tls_settings(app_config)

    if tls_info["is_postgres"]:
        existing_connect_args = dict(base_options.get("connect_args") or {})
        existing_connect_args.update(tls_info["connect_args"])
        # Bound connect wait and enable TCP keepalives to detect dropped Neon/cloud connections
        connect_timeout = int(app_config.get("DB_CONNECT_TIMEOUT", 10) or 10)
        existing_connect_args.setdefault("connect_timeout", max(3, connect_timeout))
        existing_connect_args.setdefault("keepalives", 1)
        existing_connect_args.setdefault("keepalives_idle", 30)
        existing_connect_args.setdefault("keepalives_interval", 10)
        existing_connect_args.setdefault("keepalives_count", 3)
        base_options["connect_args"] = existing_connect_args
    else:
        # SQLite (tests / local dev) uses NullPool/StaticPool which rejects queue-pool kwargs
        for pg_only_key in ("pool_size", "max_overflow", "pool_timeout"):
            base_options.pop(pg_only_key, None)

    return base_options


def validate_production_transport(app_config):
    """Validate all transport security prerequisites for production startup."""
    if not app_config.get("IS_PRODUCTION"):
        return

    trust_hops = app_config.get("TRUST_PROXY_HOPS", 0)
    if isinstance(trust_hops, bool) or not isinstance(trust_hops, int) or trust_hops < 0:
        raise TransportSecurityError("TRUST_PROXY_HOPS must be a non-negative integer.")

    if not app_config.get("ENFORCE_HTTPS", True):
        raise TransportSecurityError("ENFORCE_HTTPS cannot be disabled in production.")

    if not app_config.get("ENFORCE_WSS", True):
        raise TransportSecurityError("ENFORCE_WSS cannot be disabled in production.")

    if not app_config.get("SESSION_COOKIE_SECURE", True):
        raise TransportSecurityError("SESSION_COOKIE_SECURE must be enabled in production.")

    validate_cors_origins(app_config.get("CORS_ORIGINS"), is_production=True)
    resolve_database_tls_settings(app_config)


def configure_proxy_fix(app):
    """Install bounded ProxyFix middleware only when TRUST_PROXY_HOPS > 0."""
    hops = int(app.config.get("TRUST_PROXY_HOPS", 0) or 0)
    if hops > 0:
        app.wsgi_app = ProxyFix(
            app.wsgi_app,
            x_for=hops,
            x_proto=hops,
            x_host=hops,
            x_port=hops,
            x_prefix=0,
        )


def enforce_https_request(app_config):
    """Enforce HTTPS in production or when ENFORCE_HTTPS is enabled."""
    if not app_config.get("ENFORCE_HTTPS"):
        return None

    exempt_paths = set(app_config.get("HTTPS_EXEMPT_PATHS") or ())
    if request.path in exempt_paths:
        return None

    if request.is_secure:
        return None

    if request.method in SAFE_REDIRECT_METHODS:
        https_url = request.url.replace("http://", "https://", 1)
        return redirect(https_url, code=308)

    return jsonify({
        "success": False,
        "message": "HTTPS is required for this request.",
    }), 403


def apply_transport_security_headers(response, app_config):
    """Apply hardened HTTP response security headers including HSTS over HTTPS."""
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Permitted-Cross-Domain-Policies", "none")
    response.headers.setdefault(
        "Permissions-Policy",
        "camera=(), microphone=(), geolocation=()",
    )
    response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )

    should_emit_hsts = (
        bool(app_config.get("IS_PRODUCTION") or app_config.get("ENFORCE_HTTPS"))
        and request.is_secure
    )
    if should_emit_hsts:
        max_age = int(app_config.get("HSTS_MAX_AGE", 31536000))
        response.headers.setdefault(
            "Strict-Transport-Security",
            f"max-age={max_age}; includeSubDomains",
        )

    return response
