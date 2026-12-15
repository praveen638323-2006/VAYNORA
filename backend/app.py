import os
from flask import Flask, jsonify
from flask_cors import CORS
from sqlalchemy import text

from config import Config
from extensions import db, migrate, jwt, socketio
from models import User, Conversation, ConversationMember, Message, MessageReceipt  # noqa: F401
from routes.auth import auth_bp
from routes.conversations import conversations_bp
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

    Config.validate_production(app.config)

    # Register blueprints
    app.register_blueprint(auth_bp)
    app.register_blueprint(conversations_bp)

    # Enable frontend communication
    cors_origins = app.config.get("CORS_ORIGINS", ["http://localhost:5173"])
    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": cors_origins,
                "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                "allow_headers": ["Content-Type", "Authorization"],
            }
        }
    )

    # Initialize extensions
    db.init_app(app)
    migrate.init_app(app, db)
    jwt.init_app(app)
    _register_jwt_handlers()
    _register_error_handlers(app)

    socketio.init_app(
        app,
        cors_allowed_origins=cors_origins,
        max_http_buffer_size=1024 * 1024,
    )
    register_socket_events(socketio)

    @app.after_request
    def apply_security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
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
            app.logger.exception("Database connection failed")

            return jsonify({
                "success": False,
                "message": "Database connection failed."
            }), 500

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
