from flask import Flask, jsonify
from flask_cors import CORS
from sqlalchemy import text

from config import Config
from extensions import db, migrate, jwt, socketio
from models import User, Conversation, ConversationMember, Message
from routes.auth import auth_bp
from routes.conversations import conversations_bp


def create_app():
    app = Flask(__name__)

    # Load configuration
    app.config.from_object(Config)
    app.register_blueprint(auth_bp)
    app.register_blueprint(conversations_bp)
    # Enable frontend communication
    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": "http://localhost:5173"
            }
        }
    )

    # Initialize extensions
    db.init_app(app)
    migrate.init_app(app, db)
    jwt.init_app(app)

    socketio.init_app(
        app,
        cors_allowed_origins=["http://localhost:5173"]
    )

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
    socketio.run(
        app,
        host="127.0.0.1",
        port=5000,
        debug=True
    )