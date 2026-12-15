import re
from flask import Blueprint, request, jsonify
from sqlalchemy import select
from flask_jwt_extended import (
    create_access_token,
    jwt_required,
    get_jwt_identity
)

from extensions import db
from models import User

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _get_current_user():
    """Resolve the JWT identity into an active User instance."""
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({
            "success": False,
            "message": "Invalid authentication token"
        }), 401)

    user = db.session.get(User, user_id)
    if not user:
        return None, (jsonify({
            "success": False,
            "message": "User not found"
        }), 404)

    if not user.is_active:
        return None, (jsonify({
            "success": False,
            "message": "Account is inactive"
        }), 403)

    return user, None


# USER REGISTRATION
@auth_bp.route("/register", methods=["POST"])
def register():

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    full_name = data.get("full_name")
    email = data.get("email")
    password = data.get("password")

    if not all(isinstance(value, str) for value in [
        full_name, email, password
    ]):
        return jsonify({
            "success": False,
            "message": "All fields must be valid text"
        }), 400

    full_name = full_name.strip()
    email = email.strip().lower()

    if not full_name or not email or not password:
        return jsonify({
            "success": False,
            "message": "All fields are required"
        }), 400

    if len(full_name) > 100 or len(email) > 120:
        return jsonify({
            "success": False,
            "message": "Name or email is too long"
        }), 400

    if not _EMAIL_REGEX.match(email):
        return jsonify({
            "success": False,
            "message": "Please provide a valid email address"
        }), 400

    if len(password) < 8:
        return jsonify({
            "success": False,
            "message": "Password must contain at least 8 characters"
        }), 400

    if len(password) > 128:
        return jsonify({
            "success": False,
            "message": "Password is too long"
        }), 400

    existing_user = db.session.execute(
        select(User).where(User.email == email)
    ).scalar_one_or_none()

    if existing_user:
        return jsonify({
            "success": False,
            "message": "Email already registered"
        }), 409

    new_user = User(
        full_name=full_name,
        email=email
    )

    new_user.set_password(password)

    try:
        db.session.add(new_user)
        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Account created successfully",
            "user": {
                "id": new_user.id,
                "full_name": new_user.full_name,
                "email": new_user.email
            }
        }), 201

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Registration failed"
        }), 500


# USER LOGIN
@auth_bp.route("/login", methods=["POST"])
def login():

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    email = data.get("email")
    password = data.get("password")

    if not isinstance(email, str) or not isinstance(password, str):
        return jsonify({
            "success": False,
            "message": "Email and password are required"
        }), 400

    email = email.strip().lower()

    if not email or not password:
        return jsonify({
            "success": False,
            "message": "Email and password are required"
        }), 400

    user = db.session.execute(
        select(User).where(User.email == email)
    ).scalar_one_or_none()

    if not user or not user.check_password(password):
        return jsonify({
            "success": False,
            "message": "Invalid email or password"
        }), 401

    if not user.is_active:
        return jsonify({
            "success": False,
            "message": "Account is inactive"
        }), 403

    access_token = create_access_token(
        identity=str(user.id)
    )

    return jsonify({
        "success": True,
        "message": "Login successful",
        "access_token": access_token,
        "user": {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email
        }
    }), 200


# GET LOGGED-IN USER PROFILE
@auth_bp.route("/me", methods=["GET"])
@jwt_required()
def get_profile():

    user, err = _get_current_user()
    if err:
        return err

    return jsonify({
        "success": True,
        "user": {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "profile_picture": user.profile_picture,
            "created_at": user.created_at.isoformat()
        }
    }), 200


# UPDATE LOGGED-IN USER PROFILE
@auth_bp.route("/me", methods=["PUT"])
@jwt_required()
def update_profile():

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    full_name = data.get("full_name")

    if not isinstance(full_name, str):
        return jsonify({
            "success": False,
            "message": "Full name must be text"
        }), 400

    full_name = full_name.strip()

    if not full_name:
        return jsonify({
            "success": False,
            "message": "Full name cannot be empty"
        }), 400

    if len(full_name) > 100:
        return jsonify({
            "success": False,
            "message": "Full name cannot exceed 100 characters"
        }), 400

    user, err = _get_current_user()
    if err:
        return err

    try:
        user.full_name = full_name

        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Profile updated successfully",
            "user": {
                "id": user.id,
                "full_name": user.full_name,
                "email": user.email,
                "profile_picture": user.profile_picture
            }
        }), 200

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Profile update failed"
        }), 500
