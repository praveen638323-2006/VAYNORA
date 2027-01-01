# Patch stdlib before ssl/urllib3/boto3/firebase_admin are imported under gevent Gunicorn workers
# to prevent Python 3.12+ SSLContext.minimum_version RecursionError during HTTPS calls (B2/Firebase).
import sys as _sys

if "gunicorn" in _sys.modules or any("gevent" in str(arg).lower() for arg in _sys.argv):
    try:
        from gevent import monkey as _gevent_monkey

        _gevent_monkey.patch_all()
    except ImportError:
        pass

import os
import time
from uuid import uuid4
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from sqlalchemy import text

from config import Config
from extensions import db, migrate, jwt, socketio
from models import (  # noqa: F401
    User,
    Workspace,
    WorkspaceMember,
    WorkspaceInvitation,
    WorkspaceActivity,
    WorkspaceConversationState,
    WorkspaceInternalNote,
    WorkspaceApproval,
    WorkspaceApprovalHistory,
    Conversation,
    ConversationMember,
    Message,
    MessageReceipt,
    MessageHidden,
    MessageReminder,
    Task,
    KnowledgeCollection,
    KnowledgeItem,
    KnowledgeTag,
    BlockedUser,
    ArchiveCategory,
    ArchiveConversationMeta,
    ArchiveEvent,
    ArchiveVaultSecurity,
    ArchiveVaultSession,
    GroupAuditLog,
    GroupInvitation,
    GroupReport,
    PersonalChatSecurity,
    PersonalChatSession,
    WorkspaceCustomer,
    WorkspaceTag,
    WorkspaceConversationTag,
    WorkspaceResponseTemplate,
    WorkspaceSlaPolicy,
    Moment,
    MomentView,
    MomentReaction,
    MomentPrivacy,
    MusicProvider,
    MusicTrackMetadata,
    MusicSyncHistory,
    UserFavoriteTrack,
)
from routes.auth import auth_bp
from routes.moments import moments_bp
from routes.music import music_bp
from routes.games import games_bp
from routes.conversations import conversations_bp
from routes.knowledge import knowledge_bp
from routes.blocks import blocks_bp
from routes.archive_vault import archive_vault_bp
from routes.group_management import group_mgmt_bp
from routes.lock_vault import lock_vault_bp
from routes.personal_chat_security import personal_chat_security_bp
from routes.vault_security import vault_security_bp
from routes.tasks import tasks_bp
from routes.workspaces import workspaces_bp
from routes.workspace_ops import workspace_ops_bp
from routes.workspace_crm import workspace_crm_bp
from routes.workspace_templates import workspace_templates_bp
from routes.workspace_analytics import workspace_analytics_bp
from services.auth_security_service import is_jwt_revoked
from services.key_manager import validate_key_configuration
from services.moment_cleanup_service import start_moment_cleanup_scheduler
from services.redis_service import (
    build_socketio_redis_url,
    check_redis_health,
    init_redis,
    sanitize_redis_url,
    validate_redis_url,
)
from services.transport_security import (
    apply_transport_security_headers,
    build_sqlalchemy_engine_options,
    configure_proxy_fix,
    enforce_https_request,
    validate_cors_origins,
)
from sockets import register_socket_events


def _register_jwt_handlers():
    """Return consistent JSON error responses for invalid or missing JWTs."""

    @jwt.expired_token_loader
    def expired_token_callback(_jwt_header, _jwt_payload):
        return jsonify({
            "success": False,
            "message": "Session expired. Please sign in again."
        }), 401

    @jwt.invalid_token_loader
    def invalid_token_callback(_reason):
        return jsonify({
            "success": False,
            "message": "Invalid authentication token."
        }), 401

    @jwt.unauthorized_loader
    def missing_token_callback(_reason):
        return jsonify({
            "success": False,
            "message": "Authentication required."
        }), 401

    @jwt.token_in_blocklist_loader
    def check_if_token_revoked(_jwt_header, jwt_payload):
        return is_jwt_revoked(jwt_payload)

    @jwt.revoked_token_loader
    def revoked_token_callback(_jwt_header, _jwt_payload):
        return jsonify({
            "success": False,
            "message": "Session has been revoked. Please sign in again."
        }), 401


def _register_error_handlers(app):
    """Return consistent JSON errors for common HTTP failures."""

    @app.errorhandler(404)
    def not_found(_err):
        return jsonify({
            "success": False,
            "message": "Resource not found."
        }), 404

    @app.errorhandler(405)
    def method_not_allowed(_err):
        return jsonify({
            "success": False,
            "message": "Method not allowed."
        }), 405

    @app.errorhandler(500)
    def internal_error(_err):
        app.logger.exception("Unhandled server error")
        return jsonify({
            "success": False,
            "message": "Internal server error."
        }), 500


def create_app(test_config=None):
    app = Flask(__name__)

    # Load configuration
    app.config.from_object(Config)
    if test_config:
        app.config.update(test_config)
        if app.config.get("IS_PRODUCTION"):
            production_defaults = {
                "ENFORCE_HTTPS": True,
                "ENFORCE_WSS": True,
                "SOCKET_REQUIRE_ORIGIN": True,
                "SESSION_COOKIE_SECURE": True,
                "REMEMBER_COOKIE_SECURE": True,
                "JWT_COOKIE_SECURE": True,
                "PREFERRED_URL_SCHEME": "https",
            }
            for key, default_val in production_defaults.items():
                if key not in test_config:
                    app.config[key] = default_val

    Config.validate_production(app.config)
    validate_key_configuration(app.config)

    cors_origins = validate_cors_origins(
        app.config.get("CORS_ORIGINS", ["http://localhost:5173"]),
        is_production=bool(app.config.get("IS_PRODUCTION")),
    )
    app.config["CORS_ORIGINS"] = cors_origins
    app.config["SQLALCHEMY_ENGINE_OPTIONS"] = build_sqlalchemy_engine_options(app.config)

    # Register blueprints
    app.register_blueprint(auth_bp)
    app.register_blueprint(conversations_bp)
    app.register_blueprint(workspaces_bp)
    app.register_blueprint(workspace_ops_bp)
    app.register_blueprint(workspace_crm_bp)
    app.register_blueprint(workspace_templates_bp)
    app.register_blueprint(workspace_analytics_bp)
    app.register_blueprint(tasks_bp)
    app.register_blueprint(knowledge_bp)
    app.register_blueprint(blocks_bp)
    app.register_blueprint(archive_vault_bp)
    app.register_blueprint(vault_security_bp)
    app.register_blueprint(group_mgmt_bp)
    app.register_blueprint(lock_vault_bp)
    app.register_blueprint(personal_chat_security_bp)
    app.register_blueprint(moments_bp)
    app.register_blueprint(music_bp)
    app.register_blueprint(games_bp)

    # Enable frontend communication
    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": cors_origins,
                "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                "allow_headers": ["Content-Type", "Authorization", "X-CSRF-Token", "X-Vault-Token", "X-Personal-Chat-Token", "X-Request-ID"],
                "expose_headers": ["X-Request-ID"],
                "supports_credentials": True,
            }
        }
    )

    # Initialize extensions
    db.init_app(app)
    migrate.init_app(app, db)
    jwt.init_app(app)
    _register_jwt_handlers()
    _register_error_handlers(app)

    init_redis(app.config)
    raw_redis_url = (app.config.get("REDIS_URL") or "").strip()
    valid_redis, _redis_err = validate_redis_url(raw_redis_url)
    use_queue = (
        bool(raw_redis_url and valid_redis)
        and (
            not app.config.get("TESTING")
            or bool(app.config.get("SOCKETIO_TEST_MESSAGE_QUEUE"))
        )
    )
    message_queue_url = build_socketio_redis_url(app.config) if use_queue else None
    if message_queue_url:
        app.logger.info(
            "Configuring Flask-SocketIO Redis message queue at %s",
            sanitize_redis_url(message_queue_url),
        )

    socketio.init_app(
        app,
        cors_allowed_origins=cors_origins,
        max_http_buffer_size=1024 * 1024,
        cookie=None,
        ping_interval=25,
        ping_timeout=60,
        message_queue=message_queue_url,
        channel=app.config.get("REDIS_KEY_PREFIX", "vaynora"),
    )
    if not use_queue and getattr(socketio, "server", None) is not None:
        # Ensure module-level create_app() in .env does not leave a RedisManager
        # attached during in-process unittest socketio.test_client() runs.
        from socketio import Manager as _InProcessManager
        socketio.server.manager = _InProcessManager()
        socketio.server.manager.set_server(socketio.server)
        socketio.server.manager.initialize()
    register_socket_events(socketio)

    # Wrap Flask + Socket.IO middleware together so ProxyFix sets HTTPS scheme for both
    configure_proxy_fix(app)

    @app.before_request
    def enforce_https_in_production():
        g.request_started_at = time.perf_counter()
        incoming_id = (request.headers.get("X-Request-ID") or "").strip()
        # Keep only short safe identifiers from clients
        g.request_id = incoming_id[:64] if incoming_id and incoming_id.replace("-", "").isalnum() else uuid4().hex[:16]
        return enforce_https_request(app.config)

    @app.after_request
    def apply_security_headers(response):
        response = apply_transport_security_headers(response, app.config)
        req_id = getattr(g, "request_id", None)
        if req_id:
            response.headers.setdefault("X-Request-ID", req_id)
        started = getattr(g, "request_started_at", None)
        if started is not None and request.path.startswith("/api/"):
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            if elapsed_ms >= 500.0:
                app.logger.warning(
                    "slow_request id=%s method=%s path=%s status=%s duration_ms=%.1f",
                    req_id or "-",
                    request.method,
                    request.path,
                    response.status_code,
                    elapsed_ms,
                )
        # Lightweight zero-dependency gzip compression for JSON/text API payloads >= 1 KB
        try:
            accept_enc = (request.headers.get("Accept-Encoding") or "").lower()
            if (
                "gzip" in accept_enc
                and not response.direct_passthrough
                and response.status_code not in (204, 206, 304)
                and "Content-Encoding" not in response.headers
                and response.mimetype in (
                    "application/json",
                    "text/plain",
                    "text/css",
                    "application/javascript",
                )
            ):
                data = response.get_data()
                if len(data) >= 1024:
                    import gzip
                    compressed = gzip.compress(data, compresslevel=6)
                    if len(compressed) < len(data):
                        response.set_data(compressed)
                        response.headers["Content-Encoding"] = "gzip"
                        response.headers["Content-Length"] = str(len(compressed))
                        response.headers.add("Vary", "Accept-Encoding")
        except Exception:
            pass
        return response

    # Home route
    @app.route("/")
    def home():
        return jsonify({
            "success": True,
            "message": "Welcome to VAYNORA API!"
        })

    # API health check
    @app.route("/api/health")
    def health():
        return jsonify({
            "success": True,
            "message": "VAYNORA backend is running!"
        })

    # Database connection check
    @app.route("/api/health/db")
    def database_health():
        try:
            db.session.execute(text("SELECT 1"))

            return jsonify({
                "success": True,
                "message": "PostgreSQL database connected successfully!"
            })

        except Exception:
            db.session.rollback()
            app.logger.exception("Database connection failed")

            return jsonify({
                "success": False,
                "message": "Database connection failed."
            }), 500

    @app.route("/api/health/redis")
    def redis_health():
        status = check_redis_health()
        http_code = 503 if status["configured"] and not status["available"] else 200
        return jsonify({
            "success": http_code == 200,
            **status,
        }), http_code

    start_moment_cleanup_scheduler(app)
    return app


app = create_app()


if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "5000"))
    socketio.run(
        app,
        host=host,
        port=port,
        debug=app.config.get("DEBUG", False)
    )
