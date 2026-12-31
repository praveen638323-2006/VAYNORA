import logging
import os
import ssl
import threading
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import redis

logger = logging.getLogger("vaynora.redis")

_redis_lock = threading.RLock()
_redis_client = None
_redis_url = ""
_redis_prefix = "vaynora"
_ALLOWED_CERT_REQS = frozenset({"required", "optional", "none"})


def sanitize_redis_url(url):
    """Return a log-safe Redis target string with credentials stripped."""
    if not url or not isinstance(url, str):
        return None
    try:
        parsed = urlparse(url.strip())
        if parsed.scheme not in ("redis", "rediss", "unix"):
            return "<invalid-scheme>"
        if parsed.scheme == "unix":
            return f"unix://{parsed.path}"
        host = parsed.hostname or "unknown"
        port = parsed.port or 6379
        db = parsed.path or "/0"
        return f"{parsed.scheme}://{host}:{port}{db}"
    except Exception:
        return "<invalid-url>"


def validate_redis_url(url):
    """Validate REDIS_URL scheme and structure without exposing credentials."""
    if not url:
        return True, None
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False, "Invalid REDIS_URL format."
    if parsed.scheme not in ("redis", "rediss", "unix"):
        return False, "REDIS_URL must use redis://, rediss://, or unix:// scheme."
    if parsed.scheme != "unix" and not parsed.hostname:
        return False, "REDIS_URL is missing a hostname."
    return True, None


def validate_redis_tls_config(app_config):
    """
    Validate Redis TLS settings and return safe redis-py SSL kwargs + normalized URL.
    Never allows ssl_cert_reqs=none in production for rediss:// connections.
    """
    raw_url = (app_config.get("REDIS_URL") or "").strip()
    is_production = bool(app_config.get("IS_PRODUCTION"))
    if not raw_url:
        return {"is_tls": False, "ssl_kwargs": {}, "url": raw_url}

    valid, err = validate_redis_url(raw_url)
    if not valid:
        raise ValueError(err)

    parsed = urlparse(raw_url)
    if parsed.scheme != "rediss":
        return {"is_tls": False, "ssl_kwargs": {}, "url": raw_url}

    query_items = dict(parse_qsl(parsed.query, keep_blank_values=True))
    url_cert_reqs = str(query_items.get("ssl_cert_reqs") or "").strip().lower()
    env_cert_reqs = str(app_config.get("REDIS_SSL_CERT_REQS") or "").strip().lower()

    if url_cert_reqs and env_cert_reqs and url_cert_reqs != env_cert_reqs:
        raise ValueError(
            f"Conflicting Redis ssl_cert_reqs configuration: URL={url_cert_reqs} vs REDIS_SSL_CERT_REQS={env_cert_reqs}."
        )

    effective_cert_reqs = env_cert_reqs or url_cert_reqs or "required"
    if effective_cert_reqs not in _ALLOWED_CERT_REQS:
        raise ValueError(
            f"Invalid REDIS_SSL_CERT_REQS '{effective_cert_reqs}'; expected required, optional, or none."
        )

    if is_production and effective_cert_reqs != "required":
        raise ValueError(
            "Production rediss:// connections require ssl_cert_reqs='required' for TLS certificate verification."
        )

    url_ca_certs = str(query_items.get("ssl_ca_certs") or "").strip()
    env_ca_certs = str(app_config.get("REDIS_SSL_CA_CERTS") or "").strip()
    effective_ca_certs = env_ca_certs or url_ca_certs
    if effective_ca_certs and not os.path.isfile(effective_ca_certs):
        raise ValueError("Configured REDIS_SSL_CA_CERTS file was not found.")

    ssl_kwargs = {
        "ssl_cert_reqs": (
            ssl.CERT_REQUIRED
            if effective_cert_reqs == "required"
            else ssl.CERT_OPTIONAL
            if effective_cert_reqs == "optional"
            else ssl.CERT_NONE
        )
    }
    query_items["ssl_cert_reqs"] = effective_cert_reqs
    if effective_ca_certs:
        ssl_kwargs["ssl_ca_certs"] = effective_ca_certs
        query_items["ssl_ca_certs"] = effective_ca_certs

    normalized_url = urlunparse(parsed._replace(query=urlencode(query_items)))
    return {
        "is_tls": True,
        "ssl_cert_reqs": effective_cert_reqs,
        "ssl_ca_certs": effective_ca_certs or None,
        "ssl_kwargs": ssl_kwargs,
        "url": normalized_url,
    }


def build_socketio_redis_url(app_config):
    """Return a TLS-validated REDIS_URL safe for Flask-SocketIO RedisManager."""
    tls_info = validate_redis_tls_config(app_config)
    return tls_info.get("url") or ""


def key_name(*parts):
    """Build a namespaced Redis key using REDIS_KEY_PREFIX."""
    return ":".join([_redis_prefix, *(str(p) for p in parts)])


def init_redis(app_config):
    """Initialize shared Redis client from Flask config with safe timeouts."""
    global _redis_client, _redis_url, _redis_prefix

    raw_url = (app_config.get("REDIS_URL") or "").strip()
    prefix = (app_config.get("REDIS_KEY_PREFIX") or "vaynora").strip() or "vaynora"
    connect_timeout = float(app_config.get("REDIS_CONNECT_TIMEOUT", 2.0))
    socket_timeout = float(app_config.get("REDIS_SOCKET_TIMEOUT", 2.0))

    with _redis_lock:
        _redis_prefix = prefix
        _redis_url = raw_url
        _redis_client = None

        if not raw_url:
            return None

        valid, err = validate_redis_url(raw_url)
        if not valid:
            logger.error("Redis configuration rejected: %s", err)
            return None

        try:
            tls_info = validate_redis_tls_config(app_config)
            _redis_client = redis.from_url(
                tls_info["url"] or raw_url,
                decode_responses=True,
                socket_connect_timeout=connect_timeout,
                socket_timeout=socket_timeout,
                retry_on_timeout=True,
                health_check_interval=30,
                **tls_info["ssl_kwargs"],
            )
            return _redis_client
        except Exception as exc:
            logger.error(
                "Failed to initialize Redis client for %s (%s)",
                sanitize_redis_url(raw_url),
                type(exc).__name__,
            )
            _redis_client = None
            return None


def reset_redis_client():
    """Close and clear the active Redis client (used by tests and teardown)."""
    global _redis_client, _redis_url
    with _redis_lock:
        if _redis_client is not None:
            try:
                _redis_client.close()
            except Exception:
                pass
        _redis_client = None
        _redis_url = ""


def get_redis_client():
    with _redis_lock:
        return _redis_client


def check_redis_health():
    """Return safe Redis connectivity status without exposing credentials."""
    with _redis_lock:
        url = _redis_url
        client = _redis_client

    if not url:
        return {
            "configured": False,
            "available": False,
            "status": "disabled",
            "cross_worker_sync": False,
            "message": "REDIS_URL is not configured; running in single-worker in-memory mode.",
        }

    valid, err = validate_redis_url(url)
    if not valid:
        return {
            "configured": True,
            "available": False,
            "status": "invalid",
            "cross_worker_sync": False,
            "target": sanitize_redis_url(url),
            "message": err,
        }

    if client is None:
        return {
            "configured": True,
            "available": False,
            "status": "degraded",
            "cross_worker_sync": False,
            "target": sanitize_redis_url(url),
            "message": "Redis client is unavailable; cross-worker sync is degraded.",
        }

    try:
        pong = bool(client.ping())
        return {
            "configured": True,
            "available": pong,
            "status": "connected" if pong else "degraded",
            "cross_worker_sync": pong,
            "target": sanitize_redis_url(url),
            "message": "Redis connected successfully." if pong else "Redis ping returned false.",
        }
    except Exception as exc:
        logger.warning(
            "Redis health check failed for %s (%s)",
            sanitize_redis_url(url),
            type(exc).__name__,
        )
        return {
            "configured": True,
            "available": False,
            "status": "degraded",
            "cross_worker_sync": False,
            "target": sanitize_redis_url(url),
            "message": "Redis is unreachable; cross-worker messaging is degraded.",
        }
