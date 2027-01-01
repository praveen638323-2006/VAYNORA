
import json
import logging

import firebase_admin
from firebase_admin import auth, credentials
from flask import current_app

logger = logging.getLogger("vaynora.firebase")


def _build_firebase_credential(raw_service_account_json, configured_project_id):
    """Build Firebase Admin credentials from FIREBASE_SERVICE_ACCOUNT_JSON or ADC fallback."""
    if not raw_service_account_json:
        if not configured_project_id:
            raise RuntimeError("FIREBASE_PROJECT_ID is not configured.")
        return credentials.ApplicationDefault(), configured_project_id

    try:
        info = json.loads(raw_service_account_json)
    except (TypeError, ValueError) as exc:
        raise RuntimeError(
            "FIREBASE_SERVICE_ACCOUNT_JSON must be valid JSON."
        ) from exc

    if not isinstance(info, dict) or info.get("type") != "service_account":
        raise RuntimeError(
            "FIREBASE_SERVICE_ACCOUNT_JSON must be a valid service_account object."
        )

    sa_project_id = str(info.get("project_id") or "").strip()
    if configured_project_id and sa_project_id and configured_project_id != sa_project_id:
        raise RuntimeError(
            "FIREBASE_PROJECT_ID does not match FIREBASE_SERVICE_ACCOUNT_JSON project_id."
        )

    effective_project_id = configured_project_id or sa_project_id
    if not effective_project_id:
        raise RuntimeError("FIREBASE_PROJECT_ID is not configured.")

    try:
        credential = credentials.Certificate(info)
    except Exception as exc:
        raise RuntimeError(
            "Invalid FIREBASE_SERVICE_ACCOUNT_JSON certificate configuration."
        ) from exc

    return credential, effective_project_id


def get_firebase_app():
    """Initialize Firebase Admin once and reuse the app."""
    try:
        return firebase_admin.get_app()
    except ValueError:
        project_id = (current_app.config.get("FIREBASE_PROJECT_ID") or "").strip()
        service_account_json = (
            current_app.config.get("FIREBASE_SERVICE_ACCOUNT_JSON") or ""
        ).strip()

        credential, effective_project_id = _build_firebase_credential(
            service_account_json,
            project_id,
        )

        return firebase_admin.initialize_app(
            credential,
            {
                "projectId": effective_project_id,
            },
        )


def verify_firebase_id_token(id_token, check_revoked=True):
    """Verify a Firebase ID token and return its decoded claims."""
    if not id_token or not isinstance(id_token, str):
        raise ValueError("A valid Firebase ID token is required.")

    firebase_app = get_firebase_app()

    try:
        return auth.verify_id_token(
            id_token,
            app=firebase_app,
            check_revoked=check_revoked,
            clock_skew_seconds=10,
        )
    except Exception as exc:
        # Log only the exception class and a safe non-secret diagnostic hint (never tokens/claims).
        raw_msg = str(exc).lower()
        if "too early" in raw_msg:
            reason = "clock_skew_too_early"
        elif "expired" in raw_msg:
            reason = "expired_token"
        elif "audience" in raw_msg or "aud" in raw_msg:
            reason = "audience_mismatch"
        elif "issuer" in raw_msg or "iss" in raw_msg:
            reason = "issuer_mismatch"
        elif "certificate" in raw_msg:
            reason = "certificate_fetch_error"
        else:
            reason = "verification_error"
        logger.warning(
            "Firebase ID token verification failed (exc=%s reason=%s check_revoked=%s project_id=%s)",
            type(exc).__name__,
            reason,
            bool(check_revoked),
            (current_app.config.get("FIREBASE_PROJECT_ID") or "unset"),
        )
        raise ValueError("Firebase authentication failed.") from exc
