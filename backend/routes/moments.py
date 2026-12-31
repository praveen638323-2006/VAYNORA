"""Phase 5 Batch A: Moments (Stories & Status) Foundation REST API."""
from datetime import datetime, timedelta, timezone
import re
import uuid

from flask import Blueprint, Response, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import and_, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from extensions import db, socketio
from models import (
    BlockedUser,
    Conversation,
    ConversationMember,
    Moment,
    MomentPrivacy,
    MomentReaction,
    MomentView,
    User,
)
from services.attachment_storage import (
    AttachmentSecurityError,
    decrypt_moment_bytes,
    detect_mime_and_verify_signature,
    encrypt_moment_bytes,
    get_moment_storage,
    sanitize_original_filename,
)
from services.block_service import is_blocked_between
from services.key_manager import KeyManagementError
from services.messaging_service import create_message
from services.moment_cleanup_service import cleanup_expired_moments
from services.presence_service import get_online_user_ids
from sockets import user_room_name

moments_bp = Blueprint("moments", __name__, url_prefix="/api/moments")

ALLOWED_IMAGE_EXTENSIONS = frozenset({"png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "heic", "heif"})
ALLOWED_VIDEO_EXTENSIONS = frozenset({"mp4", "webm"})
SAFE_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
SAFE_BG_PRESETS = frozenset({
    "linear-gradient(135deg, #4c1d95 0%, #7c3aed 55%, #0ea5e9 100%)",
    "linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #334155 100%)",
    "linear-gradient(135deg, #064e3b 0%, #059669 55%, #06b6d4 100%)",
    "linear-gradient(135deg, #701a75 0%, #c026d3 55%, #f43f5e 100%)",
    "linear-gradient(135deg, #7c2d12 0%, #ea580c 55%, #f59e0b 100%)",
    "linear-gradient(135deg, #1e1b4b 0%, #4338ca 55%, #8b5cf6 100%)",
})
DEFAULT_BG = "linear-gradient(135deg, #4c1d95 0%, #7c3aed 55%, #0ea5e9 100%)"


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (jsonify({"success": False, "message": "Invalid authentication token."}), 401)
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (jsonify({"success": False, "message": "Account unavailable or inactive."}), 403)
    return user, None


def _can_view_moment(moment, viewer_id):
    """Server-side authorization check for a Moment."""
    if not moment or moment.is_deleted or moment.is_expired():
        return False
    if int(moment.user_id) == int(viewer_id):
        return True
    if is_blocked_between(moment.user_id, viewer_id):
        return False
    mode = moment.privacy_mode or "contacts"
    if mode == "only":
        return moment.privacy_entries.filter_by(target_user_id=int(viewer_id), rule="include").first() is not None
    if mode == "except":
        excluded = moment.privacy_entries.filter_by(target_user_id=int(viewer_id), rule="exclude").first()
        return excluded is None
    return True


def _extract_extension(filename):
    if not filename or "." not in filename:
        return ""
    return filename.rsplit(".", 1)[-1].lower().strip()


def _get_blocked_user_ids(user_id):
    uid = int(user_id)
    rows = BlockedUser.query.filter(
        or_(BlockedUser.blocker_id == uid, BlockedUser.blocked_id == uid)
    ).all()
    blocked = set()
    for r in rows:
        if r.blocker_id == uid:
            blocked.add(int(r.blocked_id))
        else:
            blocked.add(int(r.blocker_id))
    return blocked


def _eligible_viewer_ids(moment):
    """Return active user IDs allowed to see this moment (excluding owner & blocked users)."""
    owner_id = int(moment.user_id)
    blocked_ids = _get_blocked_user_ids(owner_id)
    mode = moment.privacy_mode or "contacts"

    if mode == "only":
        allowed = {
            int(e.target_user_id)
            for e in moment.privacy_entries.filter_by(rule="include").all()
        }
        allowed -= blocked_ids
        allowed.discard(owner_id)
        if not allowed:
            return []
        rows = User.query.filter(User.id.in_(allowed), User.is_active.is_(True)).all()
        return [int(u.id) for u in rows]

    excluded = set(blocked_ids)
    excluded.add(owner_id)
    if mode == "except":
        excluded.update(
            int(e.target_user_id)
            for e in moment.privacy_entries.filter_by(rule="exclude").all()
        )
    rows = User.query.filter(
        User.is_active.is_(True),
        ~User.id.in_(excluded),
    ).all()
    return [int(u.id) for u in rows]


def _emit_moment_event(event_name, payload, target_user_ids):
    """Emit a real-time Moment event strictly to authorized user rooms."""
    seen = set()
    for uid in target_user_ids:
        uid_int = int(uid)
        if uid_int in seen:
            continue
        seen.add(uid_int)
        try:
            socketio.emit(event_name, payload, to=user_room_name(uid_int))
        except Exception:
            pass


def _find_or_create_personal_conversation(user_a_id, user_b_id):
    """Reuse an existing personal conversation between two users or create one."""
    a_id, b_id = int(user_a_id), int(user_b_id)
    my_convs = (
        db.session.query(ConversationMember.conversation_id)
        .join(Conversation, Conversation.id == ConversationMember.conversation_id)
        .filter(
            ConversationMember.user_id == a_id,
            Conversation.conversation_type == "personal",
        )
        .subquery()
    )
    shared = (
        ConversationMember.query.filter(
            ConversationMember.conversation_id.in_(db.session.query(my_convs.c.conversation_id)),
            ConversationMember.user_id == b_id,
        )
        .first()
    )
    if shared:
        conv = db.session.get(Conversation, shared.conversation_id)
        if conv:
            return conv

    conv = Conversation(conversation_type="personal", created_by=a_id)
    db.session.add(conv)
    db.session.flush()
    db.session.add_all([
        ConversationMember(conversation_id=conv.id, user_id=a_id),
        ConversationMember(conversation_id=conv.id, user_id=b_id),
    ])
    db.session.commit()
    return conv


def _moment_context_label(moment):
    if moment.moment_type == "text" and moment.text_content:
        snippet = moment.text_content.strip().replace("\n", " ")[:60]
        return f'"{snippet}"'
    if moment.caption:
        snippet = moment.caption.strip().replace("\n", " ")[:60]
        return f'{moment.moment_type} ("{snippet}")'
    return f"{moment.moment_type} Moment"


def _parse_target_user_ids(raw_value, owner_id):
    """
    Parse & strictly validate target contact IDs against active non-self users.
    Returns (valid_ids: list[int], error_message: str | None).
    """
    if raw_value in (None, "", []):
        return [], None
    items = raw_value
    if isinstance(raw_value, str):
        stripped = raw_value.strip()
        if not stripped:
            return [], None
        if stripped.startswith("["):
            import json
            try:
                parsed = json.loads(stripped)
                items = parsed if isinstance(parsed, list) else []
            except ValueError:
                return [], "Invalid target_user_ids JSON."
        else:
            items = [part.strip() for part in stripped.split(",") if part.strip()]
    if not isinstance(items, (list, tuple, set)):
        return [], "target_user_ids must be a list of contact IDs."
    valid = set()
    for val in items:
        try:
            uid = int(val)
        except (TypeError, ValueError):
            return [], "All target_user_ids must be valid integer user IDs."
        if uid <= 0:
            return [], "All target_user_ids must be positive user IDs."
        if uid != int(owner_id):
            valid.add(uid)
    if not valid:
        return [], None
    existing = User.query.filter(User.id.in_(valid), User.is_active.is_(True)).all()
    existing_ids = {int(u.id) for u in existing}
    missing = valid - existing_ids
    if missing:
        return [], "One or more selected contacts are invalid or unavailable."
    return sorted(existing_ids), None


def _apply_privacy_entries(moment, privacy_mode, target_user_ids):
    """Replace MomentPrivacy entries for the given moment and mode."""
    MomentPrivacy.query.filter_by(moment_id=moment.id).delete()
    if privacy_mode == "except":
        rule = "exclude"
    elif privacy_mode == "only":
        rule = "include"
    else:
        return
    for uid in target_user_ids:
        db.session.add(MomentPrivacy(moment_id=moment.id, target_user_id=int(uid), rule=rule))


def _serialize_owner_moment(moment):
    data = moment.to_dict(include_owner_stats=True)
    reactions = moment.reactions.all()
    summary = {}
    for r in reactions:
        summary[r.emoji] = summary.get(r.emoji, 0) + 1
    data["reaction_summary"] = summary
    data["privacy_user_ids"] = [
        int(e.target_user_id) for e in moment.privacy_entries.all()
    ]
    return data


def _sanitize_music_metadata(raw_value, max_bytes=8192):
    """Validate Moment music metadata, segment bounds, and enforce server-side rights status."""
    import json
    import math
    if raw_value in (None, "", {}):
        return None, None
    if isinstance(raw_value, str):
        stripped = raw_value.strip()
        if not stripped:
            return None, None
        try:
            parsed = json.loads(stripped)
        except ValueError:
            return None, "Invalid music_metadata JSON."
    elif isinstance(raw_value, dict):
        parsed = dict(raw_value)
    else:
        return None, "Invalid music_metadata format."

    if not isinstance(parsed, dict):
        return None, "Invalid music_metadata format."

    seg_start = parsed.get("segment_start")
    seg_end = parsed.get("segment_end")
    if seg_start is not None or seg_end is not None:
        try:
            s = float(seg_start if seg_start is not None else 0)
            e = float(seg_end if seg_end is not None else 0)
        except (TypeError, ValueError):
            return None, "Segment timestamps must be valid numbers."
        if not math.isfinite(s) or not math.isfinite(e):
            return None, "Segment timestamps must be finite numbers."
        if s < 0:
            return None, "Segment start time cannot be negative."
        if seg_end is not None and e <= s:
            return None, "Segment end time must be greater than start time."
        parsed["segment_start"] = round(s, 2)
        if seg_end is not None:
            parsed["segment_end"] = round(e, 2)
            parsed["segment_duration"] = round(e - s, 2)

    if "volume" in parsed and parsed["volume"] is not None:
        try:
            vol = float(parsed["volume"])
        except (TypeError, ValueError):
            return None, "Volume must be a number between 0 and 1."
        if not math.isfinite(vol) or vol < 0 or vol > 1:
            return None, "Volume must be between 0 and 1."
        parsed["volume"] = round(vol, 2)

    # Never trust client claims of licensed commercial sync
    license_ok = bool(current_app.config.get("MUSIC_EMBED_LICENSE_CONFIRMED", False))
    parsed["rights_status"] = "licensed" if license_ok else "preview_only"

    encoded = json.dumps(parsed, ensure_ascii=False)
    if len(encoded.encode("utf-8")) > max_bytes:
        return None, "Music metadata payload is too large."
    return encoded, None


def _sanitize_json_payload(raw_value, max_bytes=32768):
    """Safely serialize optional design/music metadata JSON with strict size bound."""
    if raw_value in (None, "", {}):
        return None
    import json
    if isinstance(raw_value, str):
        stripped = raw_value.strip()
        if not stripped:
            return None
        try:
            parsed = json.loads(stripped)
        except ValueError:
            return None
    elif isinstance(raw_value, dict):
        parsed = raw_value
    else:
        return None
    if not isinstance(parsed, dict):
        return None
    encoded = json.dumps(parsed, ensure_ascii=False)
    if len(encoded.encode("utf-8")) > max_bytes:
        return None
    return encoded


@moments_bp.route("/config", methods=["GET"])
@jwt_required()
def get_moments_config():
    user, err = _get_active_user()
    if err:
        return err
    return jsonify({
        "success": True,
        "config": {
            "expiry_hours": current_app.config.get("MOMENT_EXPIRY_HOURS", 24),
            "max_image_bytes": current_app.config.get("MOMENT_MAX_IMAGE_BYTES", 10 * 1024 * 1024),
            "max_video_bytes": current_app.config.get("MOMENT_MAX_VIDEO_BYTES", 50 * 1024 * 1024),
            "max_video_seconds": current_app.config.get("MOMENT_MAX_VIDEO_SECONDS", 60),
            "allowed_image_extensions": sorted(ALLOWED_IMAGE_EXTENSIONS),
            "allowed_video_extensions": sorted(ALLOWED_VIDEO_EXTENSIONS),
            "bg_presets": sorted(SAFE_BG_PRESETS),
        },
    })


@moments_bp.route("/me", methods=["GET"])
@jwt_required()
def list_my_moments():
    user, err = _get_active_user()
    if err:
        return err
    now = datetime.now(timezone.utc)
    rows = (
        Moment.query.filter(
            Moment.user_id == user.id,
            Moment.is_deleted.is_(False),
            Moment.expires_at > now,
        )
        .order_by(Moment.created_at.desc())
        .all()
    )
    return jsonify({
        "success": True,
        "moments": [_serialize_owner_moment(m) for m in rows],
    })


@moments_bp.route("", methods=["POST"])
@jwt_required()
def create_moment():
    user, err = _get_active_user()
    if err:
        return err

    is_multipart = request.content_type and "multipart/form-data" in request.content_type.lower()
    now = datetime.now(timezone.utc)
    expiry_hours = max(1, int(current_app.config.get("MOMENT_EXPIRY_HOURS", 24)))
    expires_at = now + timedelta(hours=expiry_hours)

    if not is_multipart:
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"success": False, "message": "Invalid JSON payload."}), 400
        text_content = (data.get("text_content") or "").strip()
        if not text_content:
            return jsonify({"success": False, "message": "Status text is required."}), 400
        if len(text_content) > 700:
            return jsonify({"success": False, "message": "Status text cannot exceed 700 characters."}), 400

        bg_style = data.get("bg_style") or DEFAULT_BG
        if bg_style not in SAFE_BG_PRESETS:
            bg_style = DEFAULT_BG
        text_color = data.get("text_color") or "#ffffff"
        if not isinstance(text_color, str) or not SAFE_COLOR_RE.match(text_color):
            text_color = "#ffffff"

        privacy_mode = (data.get("privacy_mode") or "contacts").strip().lower()
        if privacy_mode not in {"contacts", "except", "only"}:
            return jsonify({"success": False, "message": "Invalid privacy mode."}), 400
        target_ids, target_err = _parse_target_user_ids(data.get("target_user_ids"), user.id)
        if target_err:
            return jsonify({"success": False, "message": target_err}), 400
        design_json = _sanitize_json_payload(data.get("design"), max_bytes=49152)
        music_json, music_err = _sanitize_music_metadata(data.get("music_metadata"), max_bytes=8192)
        if music_err:
            return jsonify({"success": False, "message": music_err}), 400

        moment = Moment(
            user_id=user.id,
            moment_type="text",
            text_content=text_content,
            bg_style=bg_style,
            text_color=text_color,
            design_json=design_json,
            music_metadata_json=music_json,
            is_encrypted=False,
            privacy_mode=privacy_mode,
            created_at=now,
            expires_at=expires_at,
        )
        db.session.add(moment)
        db.session.flush()
        _apply_privacy_entries(moment, privacy_mode, target_ids)
        db.session.commit()
        payload = moment.to_dict(include_owner_stats=False)
        _emit_moment_event("moment:created", {"moment": payload}, _eligible_viewer_ids(moment))
        return jsonify({"success": True, "moment": _serialize_owner_moment(moment)}), 201

    # Multipart photo / video upload
    file_obj = request.files.get("file")
    if file_obj is None or not file_obj.filename:
        return jsonify({"success": False, "message": "Please select an image or video file."}), 400

    original_filename = sanitize_original_filename(file_obj.filename)
    if not original_filename:
        return jsonify({"success": False, "message": "Invalid file name."}), 400

    ext = _extract_extension(original_filename)
    if ext in ALLOWED_IMAGE_EXTENSIONS:
        moment_type = "image"
        max_bytes = int(current_app.config.get("MOMENT_MAX_IMAGE_BYTES", 10 * 1024 * 1024))
    elif ext in ALLOWED_VIDEO_EXTENSIONS:
        moment_type = "video"
        max_bytes = int(current_app.config.get("MOMENT_MAX_VIDEO_BYTES", 50 * 1024 * 1024))
    else:
        return jsonify({"success": False, "message": "Unsupported media type. Only images and MP4/WebM videos are allowed."}), 400

    raw_bytes = file_obj.read(max_bytes + 1)
    if not raw_bytes:
        return jsonify({"success": False, "message": "Uploaded file is empty."}), 400
    if len(raw_bytes) > max_bytes:
        limit_mb = max(1, round(max_bytes / (1024 * 1024)))
        return jsonify({"success": False, "message": f"File exceeds the {limit_mb} MB limit for {moment_type} Moments."}), 413

    try:
        verified_mime = detect_mime_and_verify_signature(raw_bytes, ext, message_type="file")
    except AttachmentSecurityError as exc:
        return jsonify({"success": False, "message": str(exc)}), 400

    duration_seconds = None
    raw_duration = request.form.get("duration_seconds")
    if moment_type == "video" and raw_duration not in (None, ""):
        try:
            duration_seconds = float(raw_duration)
        except ValueError:
            return jsonify({"success": False, "message": "Invalid video duration value."}), 400
        if duration_seconds <= 0:
            return jsonify({"success": False, "message": "Video duration must be positive."}), 400
        max_seconds = int(current_app.config.get("MOMENT_MAX_VIDEO_SECONDS", 60))
        if duration_seconds > max_seconds:
            return jsonify({"success": False, "message": f"Video duration exceeds the {max_seconds}-second limit."}), 400

    caption = (request.form.get("caption") or "").strip()[:300] or None
    privacy_mode = (request.form.get("privacy_mode") or "contacts").strip().lower()
    if privacy_mode not in {"contacts", "except", "only"}:
        return jsonify({"success": False, "message": "Invalid privacy mode."}), 400
    target_ids, target_err = _parse_target_user_ids(request.form.get("target_user_ids"), user.id)
    if target_err:
        return jsonify({"success": False, "message": target_err}), 400
    design_json = _sanitize_json_payload(request.form.get("design"), max_bytes=49152)
    music_json, music_err = _sanitize_music_metadata(request.form.get("music_metadata"), max_bytes=8192)
    if music_err:
        return jsonify({"success": False, "message": music_err}), 400

    storage_name = f"{uuid.uuid4().hex}.{ext}"
    try:
        encrypted_bytes = encrypt_moment_bytes(raw_bytes, user.id, storage_name, current_app.config)
        storage = get_moment_storage(current_app)
        storage.put_bytes(storage_name, encrypted_bytes, content_type="application/octet-stream")
    except (AttachmentSecurityError, KeyManagementError) as exc:
        return jsonify({"success": False, "message": str(exc)}), 500

    moment = Moment(
        user_id=user.id,
        moment_type=moment_type,
        caption=caption,
        design_json=design_json,
        music_metadata_json=music_json,
        storage_name=storage_name,
        original_filename=original_filename,
        mime_type=verified_mime,
        file_size=len(raw_bytes),
        duration_seconds=duration_seconds,
        is_encrypted=True,
        privacy_mode=privacy_mode,
        created_at=now,
        expires_at=expires_at,
    )
    try:
        db.session.add(moment)
        db.session.flush()
        _apply_privacy_entries(moment, privacy_mode, target_ids)
        db.session.commit()
    except Exception:
        db.session.rollback()
        get_moment_storage(current_app).delete(storage_name)
        return jsonify({"success": False, "message": "Failed to save Moment."}), 500

    public_payload = moment.to_dict(include_owner_stats=False)
    _emit_moment_event("moment:created", {"moment": public_payload}, _eligible_viewer_ids(moment))
    return jsonify({"success": True, "moment": _serialize_owner_moment(moment)}), 201


@moments_bp.route("/<int:moment_id>/media", methods=["GET"])
@jwt_required()
def get_moment_media(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if not _can_view_moment(moment, user.id):
        return jsonify({"success": False, "message": "You do not have permission to view this Moment."}), 403
    if not moment.storage_name:
        return jsonify({"success": False, "message": "This Moment has no media attachment."}), 404

    storage = get_moment_storage(current_app)
    stored = storage.get_bytes(moment.storage_name)
    if stored is None:
        return jsonify({"success": False, "message": "Moment media is unavailable."}), 404

    try:
        plaintext = decrypt_moment_bytes(stored, moment.user_id, moment.storage_name, current_app.config)
    except (AttachmentSecurityError, KeyManagementError):
        return jsonify({"success": False, "message": "Failed to decrypt Moment media."}), 500

    resp = Response(plaintext, mimetype=moment.mime_type or "application/octet-stream")
    resp.headers["Cache-Control"] = "private, no-store"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@moments_bp.route("/<int:moment_id>", methods=["DELETE"])
@jwt_required()
def delete_moment(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if int(moment.user_id) != int(user.id):
        return jsonify({"success": False, "message": "Only the owner can delete this Moment."}), 403

    storage_name = moment.storage_name
    eligible_ids = _eligible_viewer_ids(moment)
    moment.is_deleted = True
    moment.deleted_at = datetime.now(timezone.utc)
    db.session.commit()

    if storage_name:
        get_moment_storage(current_app).delete(storage_name)

    _emit_moment_event(
        "moment:deleted",
        {"moment_id": moment.id, "user_id": moment.user_id},
        eligible_ids + [int(user.id)],
    )
    return jsonify({"success": True, "message": "Moment deleted."})


# ---------------------------------------------------------------------------
# Phase 5 Batch B: Story Feed, Detail, Views, Reactions & Private Replies
# ---------------------------------------------------------------------------

@moments_bp.route("/feed", methods=["GET"])
@jwt_required()
def get_moments_feed():
    user, err = _get_active_user()
    if err:
        return err

    now = datetime.now(timezone.utc)
    blocked_ids = _get_blocked_user_ids(user.id)
    excluded_owners = set(blocked_ids)
    excluded_owners.add(int(user.id))

    candidates = (
        Moment.query.options(selectinload(Moment.owner))
        .filter(
            Moment.is_deleted.is_(False),
            Moment.expires_at > now,
            ~Moment.user_id.in_(excluded_owners),
        )
        .order_by(Moment.created_at.asc())
        .all()
    )

    # Filter strictly by server-side privacy rules
    eligible_moments = [m for m in candidates if _can_view_moment(m, user.id)]
    if not eligible_moments:
        return jsonify({"success": True, "groups": []})

    moment_ids = [m.id for m in eligible_moments]
    viewed_ids = {
        int(v.moment_id)
        for v in MomentView.query.filter(
            MomentView.viewer_id == user.id,
            MomentView.moment_id.in_(moment_ids),
        ).all()
    }
    my_reactions = {
        int(r.moment_id): r.emoji
        for r in MomentReaction.query.filter(
            MomentReaction.user_id == user.id,
            MomentReaction.moment_id.in_(moment_ids),
        ).all()
    }

    groups_map = {}
    for m in eligible_moments:
        owner_id = int(m.user_id)
        has_viewed = m.id in viewed_ids
        item = m.to_dict(
            include_owner_stats=False,
            viewer_has_viewed=has_viewed,
            my_reaction=my_reactions.get(m.id),
        )
        grp = groups_map.get(owner_id)
        if not grp:
            grp = {
                "user": {
                    "id": owner_id,
                    "full_name": m.owner.full_name if m.owner else "User",
                    "profile_picture": m.owner.profile_picture if m.owner else None,
                },
                "moments": [],
                "has_unviewed": False,
                "latest_at": item["created_at"],
                "total_count": 0,
            }
            groups_map[owner_id] = grp
        grp["moments"].append(item)
        grp["total_count"] += 1
        if not has_viewed:
            grp["has_unviewed"] = True
        if item["created_at"] and (not grp["latest_at"] or item["created_at"] > grp["latest_at"]):
            grp["latest_at"] = item["created_at"]

    # Sort: unviewed groups first, then newest story first
    groups = sorted(
        groups_map.values(),
        key=lambda g: (1 if g["has_unviewed"] else 0, g["latest_at"] or ""),
        reverse=True,
    )
    return jsonify({"success": True, "groups": groups})


@moments_bp.route("/<int:moment_id>", methods=["GET"])
@jwt_required()
def get_moment_detail(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if not _can_view_moment(moment, user.id):
        return jsonify({"success": False, "message": "You do not have permission to view this Moment."}), 403

    is_owner = int(moment.user_id) == int(user.id)
    viewed = (
        False
        if is_owner
        else MomentView.query.filter_by(moment_id=moment.id, viewer_id=user.id).first() is not None
    )
    reaction_row = (
        None
        if is_owner
        else MomentReaction.query.filter_by(moment_id=moment.id, user_id=user.id).first()
    )
    return jsonify({
        "success": True,
        "moment": moment.to_dict(
            include_owner_stats=is_owner,
            viewer_has_viewed=viewed,
            my_reaction=reaction_row.emoji if reaction_row else None,
        ),
    })


@moments_bp.route("/<int:moment_id>/view", methods=["POST"])
@jwt_required()
def record_moment_view(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if not _can_view_moment(moment, user.id):
        return jsonify({"success": False, "message": "You do not have permission to view this Moment."}), 403

    # Prevent owner from recording self as another viewer
    if int(moment.user_id) == int(user.id):
        return jsonify({
            "success": True,
            "self_view": True,
            "recorded": False,
            "view_count": moment.views.count(),
        })

    existing = MomentView.query.filter_by(moment_id=moment.id, viewer_id=user.id).first()
    recorded = False
    view_row = existing
    if not existing:
        view_row = MomentView(moment_id=moment.id, viewer_id=user.id)
        db.session.add(view_row)
        try:
            db.session.commit()
            recorded = True
        except IntegrityError:
            db.session.rollback()
            view_row = MomentView.query.filter_by(moment_id=moment.id, viewer_id=user.id).first()

    view_count = moment.views.count()
    if recorded:
        _emit_moment_event(
            "moment:viewed",
            {
                "moment_id": moment.id,
                "viewer_id": user.id,
                "viewer_name": user.full_name,
                "view_count": view_count,
                "viewed_at": view_row.viewed_at.isoformat() if view_row else None,
            },
            [int(moment.user_id)],
        )

    return jsonify({
        "success": True,
        "self_view": False,
        "recorded": recorded,
        "view_count": view_count,
    })


@moments_bp.route("/<int:moment_id>/viewers", methods=["GET"])
@jwt_required()
def get_moment_viewers(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if int(moment.user_id) != int(user.id):
        return jsonify({"success": False, "message": "Only the Moment owner can view the viewer list."}), 403

    views = (
        MomentView.query.options(selectinload(MomentView.viewer))
        .filter_by(moment_id=moment.id)
        .order_by(MomentView.viewed_at.desc())
        .all()
    )
    reactions = (
        MomentReaction.query.filter_by(moment_id=moment.id).all()
    )
    reaction_by_user = {int(r.user_id): r.emoji for r in reactions}
    summary = {}
    for r in reactions:
        summary[r.emoji] = summary.get(r.emoji, 0) + 1

    viewers = []
    for v in views:
        vid = int(v.viewer_id)
        viewers.append({
            "user_id": vid,
            "full_name": v.viewer.full_name if v.viewer else "User",
            "profile_picture": v.viewer.profile_picture if v.viewer else None,
            "viewed_at": v.viewed_at.isoformat() if v.viewed_at else None,
            "reaction_emoji": reaction_by_user.get(vid),
        })

    return jsonify({
        "success": True,
        "moment_id": moment.id,
        "view_count": len(viewers),
        "reaction_count": len(reactions),
        "reaction_summary": summary,
        "viewers": viewers,
    })


@moments_bp.route("/<int:moment_id>/react", methods=["POST"])
@jwt_required()
def react_to_moment(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if not _can_view_moment(moment, user.id):
        return jsonify({"success": False, "message": "You do not have permission to react to this Moment."}), 403
    if int(moment.user_id) == int(user.id):
        return jsonify({"success": False, "message": "You cannot react to your own Moment."}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid JSON payload."}), 400

    raw_emoji = data.get("emoji")
    emoji = raw_emoji.strip() if isinstance(raw_emoji, str) else ""
    if len(emoji) > 16:
        return jsonify({"success": False, "message": "Invalid emoji reaction."}), 400

    existing = MomentReaction.query.filter_by(moment_id=moment.id, user_id=user.id).first()
    if not emoji or (existing and existing.emoji == emoji and data.get("toggle", False)):
        if existing:
            db.session.delete(existing)
            db.session.commit()
        applied_emoji = None
    elif existing:
        existing.emoji = emoji
        existing.updated_at = datetime.now(timezone.utc)
        db.session.commit()
        applied_emoji = emoji
    else:
        db.session.add(MomentReaction(moment_id=moment.id, user_id=user.id, emoji=emoji))
        db.session.commit()
        applied_emoji = emoji

    reaction_count = moment.reactions.count()
    _emit_moment_event(
        "moment:reacted",
        {
            "moment_id": moment.id,
            "user_id": user.id,
            "user_name": user.full_name,
            "emoji": applied_emoji,
            "reaction_count": reaction_count,
        },
        [int(moment.user_id)],
    )
    return jsonify({
        "success": True,
        "moment_id": moment.id,
        "my_reaction": applied_emoji,
        "reaction_count": reaction_count,
    })


@moments_bp.route("/<int:moment_id>/reply", methods=["POST"])
@jwt_required()
def reply_to_moment(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if not _can_view_moment(moment, user.id):
        return jsonify({"success": False, "message": "You do not have permission to reply to this Moment."}), 403
    if int(moment.user_id) == int(user.id):
        return jsonify({"success": False, "message": "You cannot reply to your own Moment."}), 400
    if is_blocked_between(moment.user_id, user.id):
        return jsonify({"success": False, "message": "Cannot reply because this user is blocked."}), 403

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid JSON payload."}), 400
    reply_text = (data.get("message") or "").strip()
    if not reply_text:
        return jsonify({"success": False, "message": "Reply message cannot be empty."}), 400
    if len(reply_text) > 1000:
        return jsonify({"success": False, "message": "Reply message is too long."}), 400

    conv = _find_or_create_personal_conversation(user.id, moment.user_id)
    formatted_body = f"Replied to {_moment_context_label(moment)}:\n{reply_text}"

    msg_data, _is_dup, msg_err, status_code = create_message(
        conversation_id=conv.id,
        sender_id=user.id,
        content=formatted_body,
        online_user_ids=get_online_user_ids(),
    )
    if msg_err:
        return jsonify({"success": False, "message": msg_err}), status_code

    _emit_moment_event("new_message", msg_data, [int(user.id), int(moment.user_id)])
    return jsonify({
        "success": True,
        "conversation_id": conv.id,
        "message": msg_data,
    }), 201


# ---------------------------------------------------------------------------
# Phase 5 Batch C: Audience Privacy Updates & Safe Expiry Cleanup Endpoint
# ---------------------------------------------------------------------------

@moments_bp.route("/<int:moment_id>/privacy", methods=["PATCH"])
@jwt_required()
def update_moment_privacy(moment_id):
    user, err = _get_active_user()
    if err:
        return err
    moment = db.session.get(Moment, moment_id)
    if not moment or moment.is_deleted:
        return jsonify({"success": False, "message": "Moment not found."}), 404
    if moment.is_expired():
        return jsonify({"success": False, "message": "This Moment has expired."}), 410
    if int(moment.user_id) != int(user.id):
        return jsonify({"success": False, "message": "Only the owner can update Moment privacy."}), 403

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid JSON payload."}), 400
    privacy_mode = (data.get("privacy_mode") or "").strip().lower()
    if privacy_mode not in {"contacts", "except", "only"}:
        return jsonify({"success": False, "message": "Invalid privacy mode."}), 400

    target_ids, target_err = _parse_target_user_ids(data.get("target_user_ids"), user.id)
    if target_err:
        return jsonify({"success": False, "message": target_err}), 400
    before_ids = set(_eligible_viewer_ids(moment))

    moment.privacy_mode = privacy_mode
    _apply_privacy_entries(moment, privacy_mode, target_ids)
    db.session.commit()

    after_ids = set(_eligible_viewer_ids(moment))
    removed_ids = list(before_ids - after_ids)
    added_ids = list(after_ids - before_ids)

    if removed_ids:
        _emit_moment_event(
            "moment:deleted",
            {"moment_id": moment.id, "user_id": moment.user_id},
            removed_ids,
        )
    if added_ids:
        _emit_moment_event(
            "moment:created",
            {"moment": moment.to_dict(include_owner_stats=False)},
            added_ids,
        )

    return jsonify({"success": True, "moment": _serialize_owner_moment(moment)})


@moments_bp.route("/cleanup", methods=["POST"])
@jwt_required()
def trigger_moments_cleanup():
    _user, err = _get_active_user()
    if err:
        return err
    stats = cleanup_expired_moments(app=current_app)
    return jsonify({"success": True, "cleanup": stats})
