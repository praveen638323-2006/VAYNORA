import hmac
import re
import secrets
import time
from pathlib import Path
from uuid import uuid4
from sqlalchemy.exc import IntegrityError

from services.firebase_service import verify_firebase_id_token
from services.email_otp_service import (
    get_mock_email_outbox,
    is_email_otp_test_mode_enabled,
    request_email_otp,
    verify_email_otp,
)
from flask import Blueprint, current_app, jsonify, request, send_file
from werkzeug.utils import secure_filename
from sqlalchemy import or_, select
from flask_jwt_extended import (
    get_jwt,
    get_jwt_identity,
    jwt_required,
)

from extensions import db
from models import User
from services.auth_security_service import (
    check_login_lockout,
    check_rate_limit,
    clear_login_failures,
    create_user_session_and_tokens,
    get_client_ip,
    list_active_user_sessions,
    record_login_failure,
    revoke_all_user_sessions,
    revoke_jwt_payload,
    revoke_other_user_sessions,
    revoke_session_by_id,
    rotate_refresh_token,
    validate_password_strength,
)
from services.transport_security import is_socket_origin_allowed
from services.workspace_service import (
    activate_business_account,
    create_workspace_record,
    serialize_user_account,
    serialize_workspace,
)

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _cookie_security_flags():
    samesite = str(current_app.config.get("JWT_COOKIE_SAMESITE", "Lax")).strip().capitalize()
    is_secure = bool(
        samesite == "None"
        or current_app.config.get("IS_PRODUCTION")
        or current_app.config.get("SESSION_COOKIE_SECURE")
        or request.is_secure
    )
    return {
        "secure": is_secure,
        "samesite": samesite,
        "path": "/api/auth",
    }


def _attach_auth_cookies(response, refresh_token, csrf_token):
    flags = _cookie_security_flags()
    max_age = int(current_app.config["JWT_REFRESH_TOKEN_EXPIRES"].total_seconds())
    refresh_cookie_name = current_app.config.get("REFRESH_COOKIE_NAME", "vaynora_refresh_token")
    csrf_cookie_name = current_app.config.get("CSRF_COOKIE_NAME", "vaynora_csrf_token")

    response.set_cookie(
        refresh_cookie_name,
        refresh_token,
        max_age=max_age,
        httponly=True,
        **flags,
    )
    response.set_cookie(
        csrf_cookie_name,
        csrf_token,
        max_age=max_age,
        httponly=False,
        **flags,
    )
    return response


def _clear_auth_cookies(response):
    flags = _cookie_security_flags()
    refresh_cookie_name = current_app.config.get("REFRESH_COOKIE_NAME", "vaynora_refresh_token")
    csrf_cookie_name = current_app.config.get("CSRF_COOKIE_NAME", "vaynora_csrf_token")

    response.delete_cookie(
        refresh_cookie_name,
        path=flags["path"],
        samesite=flags["samesite"],
        secure=flags["secure"],
    )
    response.delete_cookie(
        csrf_cookie_name,
        path=flags["path"],
        samesite=flags["samesite"],
        secure=flags["secure"],
    )
    return response


def _verify_csrf_for_cookie_request():
    origin = request.headers.get("Origin")
    if origin:
        allowed = current_app.config.get("CORS_ORIGINS", [])
        if not is_socket_origin_allowed(origin, allowed, require_origin=False):
            return False, "Origin not allowed for cookie request"

    csrf_cookie_name = current_app.config.get("CSRF_COOKIE_NAME", "vaynora_csrf_token")
    cookie_token = request.cookies.get(csrf_cookie_name) or ""
    header_token = request.headers.get("X-CSRF-Token") or ""
    if not cookie_token or not header_token or not hmac.compare_digest(cookie_token, header_token):
        return False, "Invalid or missing CSRF token"

    return True, None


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
    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(
        "register_ip",
        client_ip,
        max_attempts=int(current_app.config.get("AUTH_REGISTER_MAX_ATTEMPTS", 200)),
        window_seconds=600,
    )
    if not allowed:
        res = jsonify({
            "success": False,
            "message": "Too many registration attempts. Please try again later.",
        })
        res.headers["Retry-After"] = str(retry_after)
        return res, 429

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    full_name = data.get("full_name")
    email = data.get("email")
    password = data.get("password")
    account_type = data.get("account_type", "personal")
    workspace_name = data.get("workspace_name")
    industry = data.get("industry")

    if not all(isinstance(value, str) for value in [
        full_name, email, password
    ]):
        return jsonify({
            "success": False,
            "message": "All fields must be valid text"
        }), 400

    if not isinstance(account_type, str):
        return jsonify({
            "success": False,
            "message": "Invalid account_type"
        }), 400
    account_type = account_type.strip().lower()
    if account_type not in {"personal", "business"}:
        return jsonify({
            "success": False,
            "message": "account_type must be personal or business"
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

    pw_err = validate_password_strength(password)
    if pw_err:
        return jsonify({
            "success": False,
            "message": pw_err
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
        email=email,
        account_type=account_type,
    )

    new_user.set_password(password)
    if account_type == "business":
        activate_business_account(new_user)

    try:
        db.session.add(new_user)
        db.session.flush()

        created_ws = None
        created_membership = None
        if account_type == "business" and isinstance(workspace_name, str) and workspace_name.strip():
            created_ws, created_membership, ws_err, ws_status = create_workspace_record(
                new_user,
                {
                    "name": workspace_name,
                    "industry": industry,
                },
                commit=False,
            )
            if ws_err:
                db.session.rollback()
                return jsonify({
                    "success": False,
                    "message": ws_err
                }), ws_status

        db.session.commit()

        payload = {
            "success": True,
            "message": "Account created successfully",
            "user": serialize_user_account(new_user),
        }
        if created_ws and created_membership:
            payload["workspace"] = serialize_workspace(
                created_ws, created_membership, member_count=1, channel_count=1
            )

        return jsonify(payload), 201

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Registration failed"
        }), 500


# USER LOGIN
@auth_bp.route("/login", methods=["POST"])
def login():
    client_ip = get_client_ip(request)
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

    t0 = time.perf_counter()
    locked, retry_after = check_login_lockout(client_ip, email)
    lockout_ms = (time.perf_counter() - t0) * 1000.0
    if locked:
        res = jsonify({
            "success": False,
            "message": "Too many failed login attempts. Account temporarily locked.",
        })
        res.headers["Retry-After"] = str(retry_after)
        return res, 429

    t1 = time.perf_counter()
    user = db.session.execute(
        select(User).where(User.email == email)
    ).scalar_one_or_none()
    db_lookup_ms = (time.perf_counter() - t1) * 1000.0

    t2 = time.perf_counter()
    password_ok = bool(user and user.check_password(password))
    pw_verify_ms = (time.perf_counter() - t2) * 1000.0

    if not password_ok:
        now_locked, lock_retry = record_login_failure(client_ip, email)
        if now_locked:
            res = jsonify({
                "success": False,
                "message": "Too many failed login attempts. Account temporarily locked.",
            })
            res.headers["Retry-After"] = str(lock_retry)
            return res, 429

        return jsonify({
            "success": False,
            "message": "Invalid email or password"
        }), 401

    if not user.is_active:
        return jsonify({
            "success": False,
            "message": "Account is inactive"
        }), 403

    t3 = time.perf_counter()
    clear_login_failures(client_ip, email)
    clear_fail_ms = (time.perf_counter() - t3) * 1000.0

    t4 = time.perf_counter()
    issued = create_user_session_and_tokens(
        user,
        ip_address=client_ip,
        user_agent=request.headers.get("User-Agent"),
    )
    session_ms = (time.perf_counter() - t4) * 1000.0
    total_ms = (time.perf_counter() - t0) * 1000.0
    if total_ms >= 1000.0:
        current_app.logger.warning(
            "auth_login_timing lockout_ms=%.1f db_lookup_ms=%.1f pw_verify_ms=%.1f clear_fail_ms=%.1f session_ms=%.1f total_ms=%.1f",
            lockout_ms,
            db_lookup_ms,
            pw_verify_ms,
            clear_fail_ms,
            session_ms,
            total_ms,
        )

    response = jsonify({
        "success": True,
        "message": "Login successful",
        "access_token": issued["access_token"],
        "refresh_token": issued["refresh_token"],
        "csrf_token": issued["csrf_token"],
        "session": issued["session"],
        "user": serialize_user_account(user),
    })
    _attach_auth_cookies(response, issued["refresh_token"], issued["csrf_token"])
    return response, 200



# FIREBASE GOOGLE SIGN-IN
@auth_bp.route("/google-login", methods=["POST"])
def google_login():
    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(
        "firebase_google_login_ip",
        client_ip,
        max_attempts=30,
        window_seconds=600,
    )
    if not allowed:
        res = jsonify({
            "success": False,
            "message": "Too many Google sign-in attempts. Please try again later.",
        })
        res.headers["Retry-After"] = str(retry_after)
        return res, 429

    data = request.get_json(silent=True)
    id_token = data.get("id_token") if isinstance(data, dict) else None
    if not isinstance(id_token, str) or not id_token.strip():
        return jsonify({
            "success": False,
            "message": "Firebase ID token is required",
        }), 400

    try:
        # Token was freshly minted client-side with getIdToken(true); full RS256/aud/iss/exp verified without extra revocation RTT.
        claims = verify_firebase_id_token(id_token.strip(), check_revoked=False)
    except ValueError:
        return jsonify({
            "success": False,
            "message": "Google verification failed. Please try again.",
        }), 401

    firebase_uid = claims.get("uid")
    email = claims.get("email")
    email_verified = claims.get("email_verified") is True
    firebase_claim = claims.get("firebase", {})
    sign_in_provider = (
        firebase_claim.get("sign_in_provider")
        if isinstance(firebase_claim, dict)
        else None
    )

    if not firebase_uid or not isinstance(email, str) or sign_in_provider != "google.com":
        return jsonify({
            "success": False,
            "message": "A valid Google authentication token is required.",
        }), 401

    email = email.strip().lower()
    if len(email) > 120 or not _EMAIL_REGEX.match(email):
        return jsonify({
            "success": False,
            "message": "Invalid email address in Google token.",
        }), 401

    if not email_verified:
        return jsonify({
            "success": False,
            "code": "EMAIL_NOT_VERIFIED",
            "message": "Your Google email address must be verified before signing in.",
        }), 403

    # Single DB round-trip to look up by firebase_uid OR email (avoids 2x cross-region RTT)
    candidates = db.session.execute(
        select(User).where(or_(User.firebase_uid == firebase_uid, User.email == email))
    ).scalars().all()
    user = next((c for c in candidates if c.firebase_uid == firebase_uid), None)
    existing_email = next((c for c in candidates if c.email == email), None)

    if user:
        if user.email != email:
            return jsonify({
                "success": False,
                "message": "Account identity mismatch. Contact support.",
            }), 409
    elif existing_email:
        if existing_email.firebase_uid and existing_email.firebase_uid != firebase_uid:
            return jsonify({
                "success": False,
                "message": "Unable to link this Google account. Contact support.",
            }), 409
        # Safe link: Google proved ownership with email_verified=True and no conflicting UID exists
        existing_email.firebase_uid = firebase_uid
        user = existing_email
        try:
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            return jsonify({
                "success": False,
                "message": "Unable to link account. Please try again.",
            }), 409
    else:
        raw_name = claims.get("name")
        full_name = (
            raw_name.strip()[:100]
            if isinstance(raw_name, str) and raw_name.strip()
            else email.split("@", 1)[0][:100]
        )
        user = User(
            full_name=full_name,
            email=email,
            firebase_uid=firebase_uid,
            account_type="personal",
        )
        user.set_password(secrets.token_urlsafe(48))
        try:
            db.session.add(user)
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            return jsonify({
                "success": False,
                "message": "Account details already exist. Please try signing in.",
            }), 409

    if not user.is_active:
        return jsonify({"success": False, "message": "Account is inactive"}), 403

    issued = create_user_session_and_tokens(
        user,
        ip_address=client_ip,
        user_agent=request.headers.get("User-Agent"),
    )
    response = jsonify({
        "success": True,
        "message": "Google sign-in successful",
        "access_token": issued["access_token"],
        "refresh_token": issued["refresh_token"],
        "csrf_token": issued["csrf_token"],
        "session": issued["session"],
        "user": serialize_user_account(user),
    })
    _attach_auth_cookies(response, issued["refresh_token"], issued["csrf_token"])
    return response, 200


# FIREBASE VERIFIED EMAIL/PASSWORD LOGIN
@auth_bp.route("/firebase-email-login", methods=["POST"])
def firebase_email_login():
    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(
        "firebase_email_login_ip",
        client_ip,
        max_attempts=30,
        window_seconds=600,
    )
    if not allowed:
        res = jsonify({
            "success": False,
            "message": "Too many sign-in attempts. Please try again later.",
        })
        res.headers["Retry-After"] = str(retry_after)
        return res, 429

    data = request.get_json(silent=True)
    id_token = data.get("id_token") if isinstance(data, dict) else None
    if not isinstance(id_token, str) or not id_token.strip():
        return jsonify({
            "success": False,
            "message": "Firebase ID token is required",
        }), 400

    try:
        # Token was freshly minted client-side with getIdToken(true); full RS256/aud/iss/exp verified without extra revocation RTT.
        claims = verify_firebase_id_token(id_token.strip(), check_revoked=False)
    except ValueError:
        return jsonify({
            "success": False,
            "message": "Email verification failed. Please try again.",
        }), 401

    firebase_uid = claims.get("uid")
    email = claims.get("email")
    email_verified = claims.get("email_verified") is True
    firebase_claim = claims.get("firebase", {})
    sign_in_provider = (
        firebase_claim.get("sign_in_provider")
        if isinstance(firebase_claim, dict)
        else None
    )

    if not firebase_uid or not isinstance(email, str) or sign_in_provider != "password":
        return jsonify({
            "success": False,
            "message": "A valid Firebase email authentication token is required.",
        }), 401

    if not email_verified:
        return jsonify({
            "success": False,
            "code": "EMAIL_NOT_VERIFIED",
            "message": "Please verify your email address before signing in.",
        }), 403

    email = email.strip().lower()
    user = db.session.execute(
        select(User).where(User.firebase_uid == firebase_uid)
    ).scalar_one_or_none()

    if user:
        if user.email != email:
            return jsonify({
                "success": False,
                "message": "Account identity mismatch. Contact support.",
            }), 409
    else:
        existing_email = db.session.execute(
            select(User).where(User.email == email)
        ).scalar_one_or_none()
        if existing_email:
            if existing_email.firebase_uid and existing_email.firebase_uid != firebase_uid:
                return jsonify({
                    "success": False,
                    "message": "Unable to link this account. Contact support.",
                }), 409
            existing_email.firebase_uid = firebase_uid
            user = existing_email
            try:
                db.session.commit()
            except IntegrityError:
                db.session.rollback()
                return jsonify({
                    "success": False,
                    "message": "Unable to link account. Please try again.",
                }), 409
        else:
            raw_name = data.get("full_name") if isinstance(data, dict) else None
            full_name = (
                raw_name.strip()[:100]
                if isinstance(raw_name, str) and raw_name.strip()
                else email.split("@", 1)[0][:100]
            )
            user = User(
                full_name=full_name,
                email=email,
                firebase_uid=firebase_uid,
                account_type="personal",
            )
            user.set_password(secrets.token_urlsafe(48))
            try:
                db.session.add(user)
                db.session.commit()
            except IntegrityError:
                db.session.rollback()
                return jsonify({
                    "success": False,
                    "message": "Account details already exist. Please try signing in.",
                }), 409

    if not user.is_active:
        return jsonify({"success": False, "message": "Account is inactive"}), 403

    issued = create_user_session_and_tokens(
        user,
        ip_address=client_ip,
        user_agent=request.headers.get("User-Agent"),
    )
    response = jsonify({
        "success": True,
        "message": "Login successful",
        "access_token": issued["access_token"],
        "refresh_token": issued["refresh_token"],
        "csrf_token": issued["csrf_token"],
        "session": issued["session"],
        "user": serialize_user_account(user),
    })
    _attach_auth_cookies(response, issued["refresh_token"], issued["csrf_token"])
    return response, 200


# FIREBASE PHONE OTP LOGIN / REGISTRATION
@auth_bp.route("/phone-login", methods=["POST"])
def phone_login():
    client_ip = get_client_ip(request)

    # Limit requests by IP before Firebase token verification.
    allowed, retry_after = check_rate_limit(
        "firebase_phone_login_ip",
        client_ip,
        max_attempts=20,
        window_seconds=600,
    )

    if not allowed:
        response = jsonify({
            "success": False,
            "message": "Too many phone login attempts. Please try again later.",
        })
        response.headers["Retry-After"] = str(retry_after)
        return response, 429

    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data",
        }), 400

    id_token = data.get("id_token")

    if not isinstance(id_token, str) or not id_token.strip():
        return jsonify({
            "success": False,
            "message": "Firebase ID token is required",
        }), 400

    # Verify the Firebase ID token.
    try:
        # Token was freshly minted client-side with getIdToken(true); full RS256/aud/iss/exp verified without extra revocation RTT.
        claims = verify_firebase_id_token(id_token.strip(), check_revoked=False)
    except ValueError:
        return jsonify({
            "success": False,
            "message": "Phone verification failed. Please try again.",
        }), 401

    firebase_uid = claims.get("uid")
    phone_number = claims.get("phone_number")
    firebase_claim = claims.get("firebase", {})
    sign_in_provider = (
        firebase_claim.get("sign_in_provider")
        if isinstance(firebase_claim, dict)
        else None
    )

    if (
        not firebase_uid
        or not phone_number
        or sign_in_provider != "phone"
    ):
        return jsonify({
            "success": False,
            "message": "A verified Firebase phone authentication is required.",
        }), 401

    # Limit repeated attempts for the verified phone number too.
    allowed, retry_after = check_rate_limit(
        "firebase_phone_login_number",
        phone_number,
        max_attempts=10,
        window_seconds=600,
    )

    if not allowed:
        response = jsonify({
            "success": False,
            "message": "Too many attempts for this phone number.",
        })
        response.headers["Retry-After"] = str(retry_after)
        return response, 429

    # First identify an account by its verified Firebase UID.
    user = db.session.execute(
        select(User).where(User.firebase_uid == firebase_uid)
    ).scalar_one_or_none()

    if user:
        # A Firebase identity must not silently change its linked phone.
        if user.phone_number != phone_number:
            return jsonify({
                "success": False,
                "message": "Phone identity mismatch. Contact support.",
            }), 409

    else:
        # Never link an existing account using phone-number matching alone.
        phone_user = db.session.execute(
            select(User).where(User.phone_number == phone_number)
        ).scalar_one_or_none()

        if phone_user:
            return jsonify({
                "success": False,
                "message": "Unable to complete phone sign-in. Please sign in with your existing method or contact support.",
            }), 409

        full_name = data.get("full_name")
        email = data.get("email")

        if not isinstance(full_name, str) or not isinstance(email, str):
            return jsonify({
                "success": False,
                "code": "PHONE_REGISTRATION_REQUIRED",
                "message": "Full name and email are required to create an account.",
            }), 400

        full_name = full_name.strip()
        email = email.strip().lower()

        if not full_name or len(full_name) > 100:
            return jsonify({
                "success": False,
                "message": "Please provide a valid full name.",
            }), 400

        if len(email) > 120 or not _EMAIL_REGEX.match(email):
            return jsonify({
                "success": False,
                "message": "Please provide a valid email address.",
            }), 400

        existing_email_user = db.session.execute(
            select(User).where(User.email == email)
        ).scalar_one_or_none()

        if existing_email_user:
            return jsonify({
                "success": False,
                "message": (
                    "This email already belongs to an account. "
                    "Sign in to that account before linking another login method."
                ),
            }), 409

        # User.password_hash is non-nullable.
        # Generate a random password that is never returned to the client.
        user = User(
            full_name=full_name,
            email=email,
            phone_number=phone_number,
            firebase_uid=firebase_uid,
            account_type="personal",
        )
        user.set_password(secrets.token_urlsafe(48))

        try:
            db.session.add(user)
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            return jsonify({
                "success": False,
                "message": "Account details already exist. Please try signing in.",
            }), 409
        except Exception:
            db.session.rollback()
            current_app.logger.exception(
                "Firebase phone account creation failed"
            )
            return jsonify({
                "success": False,
                "message": "Account creation failed.",
            }), 500

    if not user.is_active:
        return jsonify({
            "success": False,
            "message": "Account is inactive",
        }), 403

    # Issue the same VAYNORA session and JWT tokens as email login.
    try:
        issued = create_user_session_and_tokens(
            user,
            ip_address=client_ip,
            user_agent=request.headers.get("User-Agent"),
        )

        response = jsonify({
            "success": True,
            "message": "Phone login successful",
            "access_token": issued["access_token"],
            "refresh_token": issued["refresh_token"],
            "csrf_token": issued["csrf_token"],
            "session": issued["session"],
            "user": serialize_user_account(user),
        })

        _attach_auth_cookies(
            response,
            issued["refresh_token"],
            issued["csrf_token"],
        )

        return response, 200

    except Exception:
        db.session.rollback()
        current_app.logger.exception(
            "Firebase phone session creation failed"
        )
        return jsonify({
            "success": False,
            "message": "Unable to create login session.",
        }), 500


# DEV/TEST-ONLY EMAIL OTP (strictly disabled / 404 outside AUTH_TEST_MODE)
@auth_bp.route("/email-otp/request", methods=["POST"])
def email_otp_request():
    if not is_email_otp_test_mode_enabled(current_app.config):
        return jsonify({"success": False, "message": "Resource not found."}), 404

    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(
        "email_otp_ip",
        client_ip,
        max_attempts=10,
        window_seconds=600,
    )
    if not allowed:
        res = jsonify({"success": False, "message": "Too many OTP requests. Please try again later."})
        res.headers["Retry-After"] = str(retry_after)
        return res, 429

    data = request.get_json(silent=True)
    email = data.get("email") if isinstance(data, dict) else None
    if not isinstance(email, str):
        return jsonify({"success": False, "message": "Please provide a valid email address."}), 400

    email = email.strip().lower()
    if len(email) > 120 or not _EMAIL_REGEX.match(email):
        return jsonify({"success": False, "message": "Please provide a valid email address."}), 400

    per_email_ok, per_email_retry = check_rate_limit(
        "email_otp_target",
        email,
        max_attempts=5,
        window_seconds=600,
    )
    if not per_email_ok:
        res = jsonify({"success": False, "message": "Too many OTP requests. Please try again later."})
        res.headers["Retry-After"] = str(per_email_retry)
        return res, 429

    try:
        result = request_email_otp(email, current_app.config)
    except ValueError:
        return jsonify({"success": False, "message": "Unable to generate verification code."}), 400

    if result.get("cooldown"):
        res = jsonify({
            "success": False,
            "code": "RESEND_COOLDOWN",
            "message": f"Please wait {result['retry_after']} seconds before requesting a new code.",
            "retry_after": result["retry_after"],
        })
        res.headers["Retry-After"] = str(result["retry_after"])
        return res, 429

    # Never expose OTP code or whether the email is registered.
    return jsonify({
        "success": True,
        "message": "If the email is eligible, a verification code has been generated.",
        "expires_in_seconds": result["expires_in_seconds"],
        "resend_cooldown_seconds": result["resend_cooldown_seconds"],
    }), 200


@auth_bp.route("/email-otp/dev-outbox", methods=["GET"])
def email_otp_dev_outbox():
    """Localhost-only mocked inbox inspector for AUTH_TEST_MODE development."""
    if not is_email_otp_test_mode_enabled(current_app.config):
        return jsonify({"success": False, "message": "Resource not found."}), 404
    if request.remote_addr not in ("127.0.0.1", "::1", "localhost"):
        return jsonify({"success": False, "message": "Resource not found."}), 404

    email = (request.args.get("email") or "").strip().lower()
    items = get_mock_email_outbox()
    if email:
        items = [item for item in items if item["to"] == email]
    return jsonify({"success": True, "messages": items[-5:]}), 200


@auth_bp.route("/email-otp/verify", methods=["POST"])
def email_otp_verify():
    if not is_email_otp_test_mode_enabled(current_app.config):
        return jsonify({"success": False, "message": "Resource not found."}), 404

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data."}), 400

    email = data.get("email")
    code = data.get("code")
    if not isinstance(email, str) or not isinstance(code, str):
        return jsonify({"success": False, "message": "Email and 6-digit code are required."}), 400

    ok, reason, status_code = verify_email_otp(email, code, current_app.config)
    if not ok:
        messages = {
            "expired": "OTP expired. Please request a new code.",
            "used": "This OTP has already been used. Please request a new code.",
            "too_many_attempts": "Too many invalid attempts. Please request a new code.",
            "invalid": "Invalid verification code.",
        }
        return jsonify({
            "success": False,
            "code": reason.upper(),
            "message": messages.get(reason, "Invalid verification code."),
        }), status_code

    return jsonify({
        "success": True,
        "verified": True,
        "message": "Email verified successfully.",
    }), 200


# REFRESH TOKEN ROTATION (with CSRF double-submit verification for cookie flow)
@auth_bp.route("/refresh", methods=["POST"])
def refresh_session():
    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(
        "refresh_ip",
        client_ip,
        max_attempts=int(current_app.config.get("AUTH_REFRESH_MAX_ATTEMPTS", 200)),
        window_seconds=300,
    )
    if not allowed:
        res = jsonify({
            "success": False,
            "message": "Too many refresh requests. Please try again later.",
        })
        res.headers["Retry-After"] = str(retry_after)
        return res, 429

    data = request.get_json(silent=True) or {}
    body_token = data.get("refresh_token") if isinstance(data, dict) else None

    auth_header = request.headers.get("Authorization", "")
    bearer_token = (
        auth_header[7:].strip()
        if isinstance(auth_header, str) and auth_header.lower().startswith("bearer ")
        else None
    )

    refresh_cookie_name = current_app.config.get("REFRESH_COOKIE_NAME", "vaynora_refresh_token")
    cookie_token = request.cookies.get(refresh_cookie_name)

    using_cookie = not body_token and not bearer_token and bool(cookie_token)
    if using_cookie:
        csrf_ok, csrf_err = _verify_csrf_for_cookie_request()
        if not csrf_ok:
            return jsonify({"success": False, "message": csrf_err}), 403

    raw_refresh = body_token or bearer_token or cookie_token
    rotated, err_msg, status_code = rotate_refresh_token(raw_refresh, ip_address=client_ip)
    if err_msg:
        err_resp = jsonify({"success": False, "message": err_msg})
        _clear_auth_cookies(err_resp)
        return err_resp, status_code

    response = jsonify({
        "success": True,
        "message": "Session refreshed",
        "access_token": rotated["access_token"],
        "refresh_token": rotated["refresh_token"],
        "csrf_token": rotated["csrf_token"],
        "session": rotated["session"],
        "user": serialize_user_account(rotated["user"]),
    })
    _attach_auth_cookies(response, rotated["refresh_token"], rotated["csrf_token"])
    return response, 200


# LOGOUT CURRENT SESSION
@auth_bp.route("/logout", methods=["POST"])
@jwt_required()
def logout_current():
    user, err = _get_current_user()
    if err:
        return err

    jwt_payload = get_jwt()
    sid = jwt_payload.get("sid")
    if sid:
        revoke_session_by_id(user.id, sid, current_jwt_payload=jwt_payload, reason="logout")
    else:
        revoke_jwt_payload(jwt_payload)
        db.session.commit()

    response = jsonify({
        "success": True,
        "message": "Signed out of current session",
    })
    _clear_auth_cookies(response)
    return response, 200


# LOGOUT ALL SESSIONS
@auth_bp.route("/logout-all", methods=["POST"])
@jwt_required()
def logout_all_sessions():
    user, err = _get_current_user()
    if err:
        return err

    jwt_payload = get_jwt()
    revoked_count = revoke_all_user_sessions(
        user.id, current_jwt_payload=jwt_payload, reason="logout_all"
    )

    response = jsonify({
        "success": True,
        "message": "Signed out of all sessions",
        "revoked_count": revoked_count,
    })
    _clear_auth_cookies(response)
    return response, 200


# LIST ACTIVE SESSIONS
@auth_bp.route("/sessions", methods=["GET"])
@jwt_required()
def list_sessions():
    user, err = _get_current_user()
    if err:
        return err

    current_sid = get_jwt().get("sid")
    sessions = list_active_user_sessions(user.id, current_session_id=current_sid)
    return jsonify({
        "success": True,
        "current_session_id": current_sid,
        "total_sessions": len(sessions),
        "sessions": sessions,
    }), 200


# REVOKE SINGLE SESSION
@auth_bp.route("/sessions/<string:session_id>", methods=["DELETE"])
@jwt_required()
def revoke_single_session(session_id):
    user, err = _get_current_user()
    if err:
        return err

    jwt_payload = get_jwt()
    revoked = revoke_session_by_id(
        user.id,
        session_id,
        current_jwt_payload=jwt_payload,
        reason="user_revoked",
    )
    if not revoked:
        return jsonify({
            "success": False,
            "message": "Session not found"
        }), 404

    is_current = jwt_payload.get("sid") == revoked.session_id
    response = jsonify({
        "success": True,
        "message": "Session revoked",
        "revoked_current": is_current,
        "session_id": revoked.session_id,
    })
    if is_current:
        _clear_auth_cookies(response)
    return response, 200


# REVOKE ALL OTHER SESSIONS
@auth_bp.route("/sessions/revoke-others", methods=["POST"])
@jwt_required()
def revoke_other_sessions_route():
    user, err = _get_current_user()
    if err:
        return err

    current_sid = get_jwt().get("sid")
    revoked_count = revoke_other_user_sessions(
        user.id, keep_session_id=current_sid, reason="revoke_other_sessions"
    )
    return jsonify({
        "success": True,
        "message": "All other active sessions revoked",
        "revoked_count": revoked_count,
    }), 200


# CHANGE PASSWORD (revokes all other sessions)
@auth_bp.route("/change-password", methods=["POST"])
@jwt_required()
def change_password():
    user, err = _get_current_user()
    if err:
        return err

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "message": "Invalid request data"
        }), 400

    current_password = data.get("current_password")
    new_password = data.get("new_password")
    if not isinstance(current_password, str) or not isinstance(new_password, str):
        return jsonify({
            "success": False,
            "message": "Current password and new password are required"
        }), 400

    if not user.check_password(current_password):
        return jsonify({
            "success": False,
            "message": "Current password is incorrect"
        }), 401

    if current_password == new_password:
        return jsonify({
            "success": False,
            "message": "New password must be different from current password"
        }), 400

    pw_err = validate_password_strength(new_password)
    if pw_err:
        return jsonify({
            "success": False,
            "message": pw_err
        }), 400

    try:
        user.set_password(new_password)
        current_sid = get_jwt().get("sid")
        revoked_others = revoke_other_user_sessions(
            user.id, keep_session_id=current_sid, reason="password_changed"
        )
        return jsonify({
            "success": True,
            "message": "Password updated successfully",
            "revoked_other_sessions": revoked_others,
        }), 200
    except Exception:
        db.session.rollback()
        return jsonify({
            "success": False,
            "message": "Failed to update password"
        }), 500


# GET LOGGED-IN USER PROFILE
@auth_bp.route("/me", methods=["GET"])
@jwt_required()
def get_profile():

    user, err = _get_current_user()
    if err:
        return err

    return jsonify({
        "success": True,
        "user": serialize_user_account(user, include_created_at=True),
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

    bio_provided = "bio" in data
    sanitized_bio = None
    if bio_provided:
        raw_bio = data.get("bio")
        if raw_bio is None:
            sanitized_bio = None
        elif isinstance(raw_bio, str):
            trimmed_bio = raw_bio.strip()
            if len(trimmed_bio) > 280:
                return jsonify({
                    "success": False,
                    "message": "Bio cannot exceed 280 characters"
                }), 400
            sanitized_bio = trimmed_bio or None
        else:
            return jsonify({
                "success": False,
                "message": "Bio must be text"
            }), 400

    user, err = _get_current_user()
    if err:
        return err

    try:
        user.full_name = full_name
        if bio_provided:
            user.bio = sanitized_bio

        db.session.commit()

        return jsonify({
            "success": True,
            "message": "Profile updated successfully",
            "user": serialize_user_account(user, include_created_at=True),
        }), 200

    except Exception:
        db.session.rollback()

        return jsonify({
            "success": False,
            "message": "Profile update failed"
        }), 500


# ==========================================
# PRIVATE PROFILE AVATAR UPLOAD & SERVE
# ==========================================

MAX_AVATAR_BYTES = 5 * 1024 * 1024
ALLOWED_AVATAR_FORMATS = {
    "png": ("image/png",),
    "jpg": ("image/jpeg",),
    "jpeg": ("image/jpeg",),
    "webp": ("image/webp",),
}


def _private_avatar_dir():
    configured = current_app.config.get("AVATAR_UPLOAD_DIR")
    folder = Path(configured) if configured else Path(current_app.instance_path) / "avatars"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _verify_image_magic(payload, ext):
    if ext == "png":
        return payload.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in {"jpg", "jpeg"}:
        return payload.startswith(b"\xff\xd8\xff")
    if ext == "webp":
        return len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WEBP"
    return False


def _remove_user_avatar_files(user_id):
    from services.attachment_storage import get_avatar_storage
    storage = get_avatar_storage(current_app)
    for existing_name in storage.list_prefix(f"user_{int(user_id)}_"):
        try:
            storage.delete(existing_name)
        except Exception:
            current_app.logger.warning("Could not remove old avatar file for user_id=%s", user_id)


@auth_bp.route("/me/avatar", methods=["POST"])
@jwt_required()
def upload_avatar():
    user, err = _get_current_user()
    if err:
        return err

    if request.content_length is not None and request.content_length > MAX_AVATAR_BYTES + 512 * 1024:
        return jsonify({"success": False, "message": "Image exceeds the 5 MB limit."}), 413

    uploaded = request.files.get("avatar") or request.files.get("file")
    if uploaded is None or not uploaded.filename:
        return jsonify({"success": False, "message": "Please select an image file."}), 400

    safe_name = secure_filename(uploaded.filename)
    ext = Path(safe_name).suffix.lower().lstrip(".")
    if ext not in ALLOWED_AVATAR_FORMATS:
        return jsonify({"success": False, "message": "Only PNG, JPG, JPEG, and WEBP images are allowed."}), 415

    payload = uploaded.stream.read(MAX_AVATAR_BYTES + 1)
    if not payload:
        return jsonify({"success": False, "message": "The selected image is empty."}), 400
    if len(payload) > MAX_AVATAR_BYTES:
        return jsonify({"success": False, "message": "Image exceeds the 5 MB limit."}), 413

    if not _verify_image_magic(payload, ext):
        return jsonify({"success": False, "message": "Invalid or corrupted image file."}), 415

    from services.attachment_storage import get_avatar_storage
    storage = get_avatar_storage(current_app)
    storage_name = f"user_{user.id}_{uuid4().hex}.{ext}"
    mime = ALLOWED_AVATAR_FORMATS.get(ext, ("application/octet-stream",))[0]

    try:
        _remove_user_avatar_files(user.id)
        storage.put_bytes(storage_name, payload, content_type=mime)
        user.profile_picture = f"/api/auth/users/{user.id}/avatar?v={int(time.time())}"
        db.session.commit()
        return jsonify({
            "success": True,
            "message": "Profile image updated successfully.",
            "user": serialize_user_account(user, include_created_at=True),
        }), 200
    except Exception:
        db.session.rollback()
        try:
            storage.delete(storage_name)
        except Exception:
            pass
        current_app.logger.exception("Avatar upload failed")
        return jsonify({"success": False, "message": "Unable to update profile image."}), 500


@auth_bp.route("/users/<int:user_id>/avatar", methods=["GET"])
@jwt_required()
def get_user_avatar(user_id):
    _caller, err = _get_current_user()
    if err:
        return err

    from services.attachment_storage import bytes_to_stream, get_avatar_storage
    storage = get_avatar_storage(current_app)
    matches = storage.list_prefix(f"user_{int(user_id)}_")
    if not matches:
        return jsonify({"success": False, "message": "Avatar not found."}), 404

    avatar_name = matches[0]
    raw_bytes = storage.get_bytes(avatar_name)
    if raw_bytes is None:
        return jsonify({"success": False, "message": "Avatar not found."}), 404

    ext = Path(avatar_name).suffix.lower().lstrip(".")
    mime = ALLOWED_AVATAR_FORMATS.get(ext, ("application/octet-stream",))[0]
    return send_file(
        bytes_to_stream(raw_bytes),
        mimetype=mime,
        as_attachment=False,
        max_age=3600,
    )
