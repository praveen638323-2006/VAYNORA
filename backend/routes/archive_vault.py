from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy.orm import joinedload

from extensions import db, socketio
from models import (
    ArchiveCategory,
    ArchiveConversationMeta,
    ArchiveEvent,
    Conversation,
    ConversationMember,
    Message,
    MessageHidden,
    User,
)
from models.archive_vault import DEFAULT_ARCHIVE_CATEGORIES
from services.encryption_service import EncryptionError
from services.key_manager import KeyManagementError
from services.messaging_service import (
    compute_unread_count,
    serialize_message,
    user_room_name,
)
from services.rbac_service import verify_conversation_access
from services.vault_security_service import require_unlocked_vault

archive_vault_bp = Blueprint("archive_vault", __name__, url_prefix="/api/archive")


def _get_active_user():
    try:
        user_id = int(get_jwt_identity())
    except (ValueError, TypeError):
        return None, (
            jsonify({"success": False, "message": "Invalid authentication token"}),
            401,
        )
    user = db.session.get(User, user_id)
    if not user or not user.is_active:
        return None, (
            jsonify({"success": False, "message": "User account is unavailable or inactive"}),
            403,
        )
    return user, None


def _as_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _ensure_default_categories(user_id):
    existing = ArchiveCategory.query.filter_by(user_id=user_id).all()
    if existing:
        return existing
    created = []
    for name, color in DEFAULT_ARCHIVE_CATEGORIES:
        cat = ArchiveCategory(user_id=user_id, name=name, color=color, is_default=True)
        db.session.add(cat)
        created.append(cat)
    db.session.commit()
    return created


def record_archive_event(user_id, conversation_id, action, details=None, actor_id=None):
    db.session.add(
        ArchiveEvent(
            user_id=user_id,
            conversation_id=conversation_id,
            actor_id=actor_id if actor_id is not None else user_id,
            action=action,
            details=(details or "")[:255] or None,
        )
    )


def _get_last_messages_map(conv_ids, viewer_id):
    if not conv_ids:
        return {}
    hidden_ids = {
        row.message_id
        for row in MessageHidden.query.filter_by(user_id=viewer_id).all()
    }
    latest_by_conv = {}
    msgs = (
        Message.query.filter(Message.conversation_id.in_(conv_ids))
        .order_by(Message.conversation_id.asc(), Message.id.desc())
        .all()
    )
    for msg in msgs:
        if msg.conversation_id in latest_by_conv or msg.id in hidden_ids:
            continue
        latest_by_conv[msg.conversation_id] = serialize_message(
            msg, include_sender_name=True, current_user_id=viewer_id
        )
    return latest_by_conv


def _build_archived_items(user_id):
    """Build enriched archived conversation cards for user_id."""
    memberships = (
        ConversationMember.query.options(
            joinedload(ConversationMember.conversation)
            .joinedload(Conversation.members)
            .joinedload(ConversationMember.user)
        )
        .filter_by(user_id=user_id, is_archived=True)
        .all()
    )

    conv_ids = [m.conversation_id for m in memberships if m.conversation]
    last_messages = {}
    if conv_ids:
        try:
            last_messages = _get_last_messages_map(conv_ids, viewer_id=user_id)
        except (EncryptionError, KeyManagementError):
            current_app.logger.warning("Failed to decrypt archive previews user_id=%s", user_id)

    metas = ArchiveConversationMeta.query.filter_by(user_id=user_id).all()
    meta_by_conv = {row.conversation_id: row for row in metas}

    items = []
    for mem in memberships:
        conv = mem.conversation
        if not conv:
            continue
        other_user = None
        participants = []
        for member in conv.members:
            u = member.user
            if not u:
                continue
            p = {
                "id": u.id,
                "full_name": u.full_name,
                "email": u.email,
                "profile_picture": u.profile_picture,
                "bio": getattr(u, "bio", None),
            }
            participants.append(p)
            if conv.conversation_type == "personal" and u.id != user_id:
                other_user = p

        display_name = (
            conv.name
            if conv.conversation_type == "group" or conv.workspace_id
            else (other_user["full_name"] if other_user else "Personal Chat")
        )
        last_msg = last_messages.get(conv.id)
        last_interaction = (
            conv.last_message_at.isoformat()
            if conv.last_message_at
            else (last_msg["created_at"] if last_msg else conv.created_at.isoformat())
        )
        unread_count = compute_unread_count(conv.id, user_id, mem.last_read_message_id)
        meta = meta_by_conv.get(conv.id)
        cat = meta.category if meta and meta.category else None

        items.append({
            "conversation_id": conv.id,
            "conversation_type": "business" if conv.workspace_id else conv.conversation_type,
            "workspace_id": conv.workspace_id,
            "name": display_name or "Conversation",
            "profile_picture": other_user["profile_picture"] if other_user else None,
            "other_user": other_user,
            "participants": participants,
            "last_message": last_msg,
            "last_interaction_at": last_interaction,
            "archived_at": mem.archived_at.isoformat() if mem.archived_at else None,
            "unread_count": int(unread_count or 0),
            "category_id": cat.id if cat else None,
            "category": cat.to_dict() if cat else None,
            "is_muted": bool(mem.is_muted),
        })

    return items


@archive_vault_bp.route("/", methods=["GET"])
@jwt_required()
def list_archive_vault():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    _ensure_default_categories(user.id)
    items = _build_archived_items(user.id)

    search_q = (request.args.get("q") or "").strip().lower()
    category_raw = (request.args.get("category_id") or "").strip().lower()
    unread_only = (request.args.get("unread_only") or "").strip().lower() in {"1", "true", "yes"}
    date_filter = (request.args.get("date_filter") or "all").strip().lower()
    sort_by = (request.args.get("sort") or "recent").strip().lower()

    if search_q:
        items = [
            it
            for it in items
            if search_q
            in f"{it['name']} {(it.get('last_message') or {}).get('content') or ''}".lower()
        ]

    if category_raw:
        if category_raw == "uncategorized":
            items = [it for it in items if it["category_id"] is None]
        else:
            try:
                cat_id = int(category_raw)
                items = [it for it in items if it["category_id"] == cat_id]
            except (ValueError, TypeError):
                return jsonify({"success": False, "message": "Invalid category_id filter"}), 400

    if unread_only:
        items = [it for it in items if it["unread_count"] > 0]

    if date_filter in {"7d", "30d", "90d"}:
        days = int(date_filter[:-1])
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        items = [
            it
            for it in items
            if it["archived_at"]
            and _as_utc(datetime.fromisoformat(it["archived_at"].replace("Z", "+00:00"))) >= cutoff
        ]

    if sort_by == "oldest":
        items.sort(key=lambda x: x["archived_at"] or "")
    elif sort_by == "last_interaction":
        items.sort(key=lambda x: x["last_interaction_at"] or "", reverse=True)
    elif sort_by == "name":
        items.sort(key=lambda x: (x["name"] or "").lower())
    else:
        items.sort(key=lambda x: x["archived_at"] or "", reverse=True)

    total = len(items)
    try:
        page = max(1, int(request.args.get("page", 1)))
        limit = max(1, min(100, int(request.args.get("limit", 50))))
    except (ValueError, TypeError):
        page, limit = 1, 50
    start = (page - 1) * limit
    paged = items[start : start + limit]

    return jsonify({
        "success": True,
        "total": total,
        "page": page,
        "limit": limit,
        "conversations": paged,
    }), 200


@archive_vault_bp.route("/analytics", methods=["GET"])
@jwt_required()
def get_archive_analytics():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    items = _build_archived_items(user.id)
    now = datetime.now(timezone.utc)
    week_ago = now - timedelta(days=7)

    personal = sum(1 for i in items if i["conversation_type"] == "personal")
    business = sum(1 for i in items if i["conversation_type"] == "business")
    important = sum(
        1
        for i in items
        if (i.get("category") or {}).get("name", "").lower() == "important"
    )
    recently_archived = sum(
        1
        for i in items
        if i["archived_at"]
        and _as_utc(datetime.fromisoformat(i["archived_at"].replace("Z", "+00:00"))) >= week_ago
    )
    unread_archived = sum(1 for i in items if i["unread_count"] > 0)

    return jsonify({
        "success": True,
        "analytics": {
            "total_archived": len(items),
            "personal": personal,
            "business": business,
            "important": important,
            "recently_archived": recently_archived,
            "unread_archived": unread_archived,
        },
    }), 200


@archive_vault_bp.route("/history", methods=["GET"])
@jwt_required()
def get_archive_history():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    try:
        limit = max(1, min(100, int(request.args.get("limit", 40))))
    except (ValueError, TypeError):
        limit = 40

    events = (
        ArchiveEvent.query.filter_by(user_id=user.id)
        .order_by(ArchiveEvent.created_at.desc(), ArchiveEvent.id.desc())
        .limit(limit)
        .all()
    )
    return jsonify({
        "success": True,
        "total": len(events),
        "events": [e.to_dict() for e in events],
    }), 200


@archive_vault_bp.route("/categories", methods=["GET"])
@jwt_required()
def list_categories():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    cats = _ensure_default_categories(user.id)
    archived_items = _build_archived_items(user.id)
    counts = {}
    for item in archived_items:
        cid = item["category_id"]
        if cid is not None:
            counts[cid] = counts.get(cid, 0) + 1

    return jsonify({
        "success": True,
        "categories": [c.to_dict(count=counts.get(c.id, 0)) for c in cats],
    }), 200


@archive_vault_bp.route("/categories", methods=["POST"])
@jwt_required()
def create_category():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    _ensure_default_categories(user.id)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    name = str(data.get("name") or "").strip()[:60]
    if len(name) < 2:
        return jsonify({"success": False, "message": "Category name must be at least 2 characters"}), 400
    color = str(data.get("color") or "#8b5cf6").strip()[:24]

    dup = ArchiveCategory.query.filter(
        ArchiveCategory.user_id == user.id,
        db.func.lower(ArchiveCategory.name) == name.lower(),
    ).first()
    if dup:
        return jsonify({"success": False, "message": "A category with that name already exists"}), 409

    cat = ArchiveCategory(user_id=user.id, name=name, color=color, is_default=False)
    db.session.add(cat)
    db.session.commit()
    return jsonify({
        "success": True,
        "message": "Category created",
        "category": cat.to_dict(count=0),
    }), 201


@archive_vault_bp.route("/categories/<int:category_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_category(category_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    cat = ArchiveCategory.query.filter_by(id=category_id, user_id=user.id).first()
    if not cat:
        return jsonify({"success": False, "message": "Category not found"}), 404

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    if "name" in data:
        name = str(data.get("name") or "").strip()[:60]
        if len(name) < 2:
            return jsonify({"success": False, "message": "Category name must be at least 2 characters"}), 400
        dup = ArchiveCategory.query.filter(
            ArchiveCategory.user_id == user.id,
            ArchiveCategory.id != cat.id,
            db.func.lower(ArchiveCategory.name) == name.lower(),
        ).first()
        if dup:
            return jsonify({"success": False, "message": "A category with that name already exists"}), 409
        cat.name = name

    if "color" in data:
        cat.color = str(data.get("color") or "#8b5cf6").strip()[:24]

    db.session.commit()
    return jsonify({
        "success": True,
        "message": "Category updated",
        "category": cat.to_dict(),
    }), 200


@archive_vault_bp.route("/categories/<int:category_id>", methods=["DELETE"])
@jwt_required()
def delete_category(category_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    cat = ArchiveCategory.query.filter_by(id=category_id, user_id=user.id).first()
    if not cat:
        return jsonify({"success": False, "message": "Category not found"}), 404
    if cat.is_default:
        return jsonify({"success": False, "message": "Default categories cannot be deleted"}), 400

    # Safely unassign conversations before deleting custom category
    ArchiveConversationMeta.query.filter_by(user_id=user.id, category_id=cat.id).update(
        {"category_id": None}
    )
    db.session.delete(cat)
    db.session.commit()
    return jsonify({"success": True, "message": "Custom category removed safely"}), 200


@archive_vault_bp.route("/conversations/<int:conversation_id>/category", methods=["PATCH", "PUT"])
@jwt_required()
def assign_conversation_category(conversation_id):
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    _conv, _mem, access_err, access_status = verify_conversation_access(conversation_id, user.id)
    if access_err:
        return jsonify({"success": False, "message": access_err}), access_status

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    raw_cat = data.get("category_id")
    cat = None
    if raw_cat not in (None, ""):
        try:
            cat_id = int(raw_cat)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid category_id"}), 400
        cat = ArchiveCategory.query.filter_by(id=cat_id, user_id=user.id).first()
        if not cat:
            return jsonify({"success": False, "message": "Category not found"}), 404

    meta = ArchiveConversationMeta.query.filter_by(
        user_id=user.id, conversation_id=conversation_id
    ).first()
    if not meta:
        meta = ArchiveConversationMeta(
            user_id=user.id,
            conversation_id=conversation_id,
            category_id=cat.id if cat else None,
        )
        db.session.add(meta)
    else:
        meta.category_id = cat.id if cat else None

    record_archive_event(
        user.id,
        conversation_id,
        "category_changed",
        f"Category set to {cat.name}" if cat else "Category cleared",
    )
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Category updated",
        "conversation_id": conversation_id,
        "category": cat.to_dict() if cat else None,
    }), 200


@archive_vault_bp.route("/bulk", methods=["POST"])
@jwt_required()
def bulk_archive_action():
    user, auth_err = _get_active_user()
    if auth_err:
        return auth_err
    lock_err = require_unlocked_vault(user.id)
    if lock_err:
        return lock_err

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    action = str(data.get("action") or "").strip().lower()
    raw_ids = data.get("conversation_ids")
    if action not in {"restore", "assign_category"}:
        return jsonify({"success": False, "message": "action must be 'restore' or 'assign_category'"}), 400
    if not isinstance(raw_ids, list) or not raw_ids:
        return jsonify({"success": False, "message": "conversation_ids must be a non-empty list"}), 400

    try:
        conv_ids = sorted({int(cid) for cid in raw_ids})
    except (ValueError, TypeError):
        return jsonify({"success": False, "message": "Invalid conversation_ids"}), 400

    memberships = ConversationMember.query.filter(
        ConversationMember.user_id == user.id,
        ConversationMember.conversation_id.in_(conv_ids),
    ).all()
    mem_by_conv = {m.conversation_id: m for m in memberships}
    if len(mem_by_conv) != len(conv_ids):
        return jsonify({"success": False, "message": "One or more conversations are inaccessible"}), 403

    if action == "restore":
        restored = 0
        for cid in conv_ids:
            mem = mem_by_conv[cid]
            if mem.is_archived:
                mem.is_archived = False
                mem.archived_at = None
                record_archive_event(user.id, cid, "bulk_restored", "Restored from Archive Vault")
                restored += 1
        db.session.commit()
        for cid in conv_ids:
            try:
                socketio.emit(
                    "conversation_archive_updated",
                    {"conversation_id": cid, "is_archived": False, "archived_at": None},
                    room=user_room_name(user.id),
                )
            except Exception:
                pass
        return jsonify({
            "success": True,
            "message": f"Restored {restored} conversation(s)",
            "updated_count": restored,
        }), 200

    raw_cat = data.get("category_id")
    cat = None
    if raw_cat not in (None, ""):
        try:
            cat_id = int(raw_cat)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid category_id"}), 400
        cat = ArchiveCategory.query.filter_by(id=cat_id, user_id=user.id).first()
        if not cat:
            return jsonify({"success": False, "message": "Category not found"}), 404

    for cid in conv_ids:
        meta = ArchiveConversationMeta.query.filter_by(user_id=user.id, conversation_id=cid).first()
        if not meta:
            db.session.add(
                ArchiveConversationMeta(
                    user_id=user.id,
                    conversation_id=cid,
                    category_id=cat.id if cat else None,
                )
            )
        else:
            meta.category_id = cat.id if cat else None
        record_archive_event(
            user.id,
            cid,
            "bulk_category_changed",
            f"Bulk assigned to {cat.name}" if cat else "Bulk cleared category",
        )
    db.session.commit()

    return jsonify({
        "success": True,
        "message": f"Updated category for {len(conv_ids)} conversation(s)",
        "updated_count": len(conv_ids),
    }), 200
