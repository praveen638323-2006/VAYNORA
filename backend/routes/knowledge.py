from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import func, or_

from extensions import db
from models import (
    KnowledgeCollection,
    KnowledgeItem,
    KnowledgeTag,
    Message,
    Task,
    User,
)
from models.knowledge import KNOWLEDGE_ITEM_TYPES, knowledge_item_tags
from models.task import TASK_PRIORITIES
from services.encryption_service import DecryptionError, EncryptionError
from services.key_manager import KeyManagementError
from services.messaging_service import resolve_message_content
from services.rbac_service import verify_conversation_access

knowledge_bp = Blueprint("knowledge", __name__, url_prefix="/api/knowledge")


def _get_json_dict():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


def _get_active_user_id():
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
    return user_id, None


def _resolve_user_tags(user_id, raw_tags):
    if not isinstance(raw_tags, list):
        return []
    cleaned = []
    seen = set()
    for t in raw_tags:
        if not isinstance(t, str):
            continue
        name = t.strip().lower()[:50]
        if name and name not in seen:
            seen.add(name)
            cleaned.append(name)
    if not cleaned:
        return []

    existing = {
        tag.name: tag
        for tag in KnowledgeTag.query.filter(
            KnowledgeTag.user_id == user_id,
            KnowledgeTag.name.in_(cleaned),
        ).all()
    }
    result = []
    for name in cleaned:
        tag = existing.get(name)
        if not tag:
            tag = KnowledgeTag(user_id=user_id, name=name)
            db.session.add(tag)
            db.session.flush()
        result.append(tag)
    return result


def _validate_user_collection(user_id, collection_id):
    if collection_id in (None, ""):
        return None, None
    try:
        cid = int(collection_id)
    except (ValueError, TypeError):
        return None, ("Invalid collection_id", 400)
    col = db.session.get(KnowledgeCollection, cid)
    if not col or col.user_id != user_id:
        return None, ("Collection not found", 404)
    return cid, None


def _escape_like(value):
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@knowledge_bp.route("/overview", methods=["GET"])
@jwt_required()
def overview():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    type_rows = (
        db.session.query(KnowledgeItem.item_type, func.count(KnowledgeItem.id))
        .filter(KnowledgeItem.user_id == user_id)
        .group_by(KnowledgeItem.item_type)
        .all()
    )
    by_type = {k: int(v) for k, v in type_rows}
    total_items = sum(by_type.values())
    total_collections = KnowledgeCollection.query.filter_by(user_id=user_id).count()
    total_tags = KnowledgeTag.query.filter_by(user_id=user_id).count()
    converted_tasks = (
        KnowledgeItem.query.filter(
            KnowledgeItem.user_id == user_id,
            KnowledgeItem.converted_task_id.isnot(None),
        ).count()
    )
    return jsonify({
        "success": True,
        "overview": {
            "total_items": total_items,
            "notes": by_type.get("note", 0),
            "messages": by_type.get("message", 0),
            "documents": by_type.get("document", 0),
            "collections": total_collections,
            "tags": total_tags,
            "converted_tasks": converted_tasks,
        },
    }), 200


@knowledge_bp.route("/items", methods=["GET"])
@jwt_required()
def list_items():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    item_type = (request.args.get("type") or "").strip().lower()
    collection_raw = request.args.get("collection_id")
    tag_name = (request.args.get("tag") or "").strip().lower()
    q = (request.args.get("q") or "").strip()

    try:
        page = max(1, int(request.args.get("page", 1)))
    except (ValueError, TypeError):
        page = 1
    try:
        per_page = min(100, max(1, int(request.args.get("per_page", 20))))
    except (ValueError, TypeError):
        per_page = 20

    query = KnowledgeItem.query.filter(KnowledgeItem.user_id == user_id)

    if item_type and item_type != "all":
        if item_type not in KNOWLEDGE_ITEM_TYPES:
            return jsonify({"success": False, "message": "Invalid item type filter"}), 400
        query = query.filter(KnowledgeItem.item_type == item_type)

    if collection_raw not in (None, ""):
        try:
            cid = int(collection_raw)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid collection_id"}), 400
        query = query.filter(KnowledgeItem.collection_id == cid)

    if tag_name:
        query = query.join(
            knowledge_item_tags,
            KnowledgeItem.id == knowledge_item_tags.c.item_id,
        ).join(
            KnowledgeTag,
            KnowledgeTag.id == knowledge_item_tags.c.tag_id,
        ).filter(
            KnowledgeTag.user_id == user_id,
            KnowledgeTag.name == tag_name,
        )

    if q:
        pattern = f"%{_escape_like(q)}%"
        query = query.filter(
            or_(
                KnowledgeItem.title.ilike(pattern, escape="\\"),
                KnowledgeItem.content.ilike(pattern, escape="\\"),
            )
        )

    total = query.count()
    items = (
        query.order_by(KnowledgeItem.updated_at.desc(), KnowledgeItem.id.desc())
        .offset((page - 1) * per_page)
        .limit(per_page)
        .all()
    )
    return jsonify({
        "success": True,
        "page": page,
        "per_page": per_page,
        "total": total,
        "has_more": (page * per_page) < total,
        "items": [i.to_dict() for i in items],
    }), 200


@knowledge_bp.route("/items", methods=["POST"])
@jwt_required()
def create_item():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    item_type = str(data.get("item_type") or "note").strip().lower()
    if item_type not in KNOWLEDGE_ITEM_TYPES:
        return jsonify({"success": False, "message": "Invalid item_type"}), 400

    title = data.get("title")
    content = data.get("content")
    conversation_id = None
    message_id = None

    if item_type in ("message", "document") and data.get("message_id") is not None:
        try:
            message_id = int(data.get("message_id"))
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid message_id"}), 400
        msg = db.session.get(Message, message_id)
        if not msg:
            return jsonify({"success": False, "message": "Message not found"}), 404
        _conv, _mem, c_err, c_status = verify_conversation_access(msg.conversation_id, user_id)
        if c_err:
            return jsonify({"success": False, "message": c_err}), c_status
        conversation_id = msg.conversation_id
        if item_type == "document":
            if not msg.attachment_storage_name:
                return jsonify({"success": False, "message": "Message has no attachment"}), 400
            if not isinstance(title, str) or not title.strip():
                title = msg.attachment_original_name or "Saved document"
        else:
            try:
                resolved = resolve_message_content(msg)
            except (EncryptionError, DecryptionError, KeyManagementError):
                return jsonify({"success": False, "message": "Unable to decrypt message"}), 500
            if not isinstance(content, str) or not content.strip():
                content = resolved
            if not isinstance(title, str) or not title.strip():
                title = (resolved or "Saved message")[:80]

    if not isinstance(title, str) or not title.strip():
        return jsonify({"success": False, "message": "Title is required"}), 400
    title = title.strip()[:200]

    if content is not None:
        if not isinstance(content, str):
            return jsonify({"success": False, "message": "Content must be a string"}), 400
        content = content.strip()[:20000] or None

    collection_id, col_err = _validate_user_collection(user_id, data.get("collection_id"))
    if col_err:
        return jsonify({"success": False, "message": col_err[0]}), col_err[1]

    item = KnowledgeItem(
        user_id=user_id,
        item_type=item_type,
        title=title,
        content=content,
        collection_id=collection_id,
        conversation_id=conversation_id,
        message_id=message_id,
    )
    if "tags" in data:
        item.tags = _resolve_user_tags(user_id, data.get("tags"))

    db.session.add(item)
    db.session.commit()
    return jsonify({
        "success": True,
        "message": "Knowledge item saved",
        "item": item.to_dict(),
    }), 201


@knowledge_bp.route("/items/<int:item_id>", methods=["GET"])
@jwt_required()
def get_item(item_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    item = db.session.get(KnowledgeItem, item_id)
    if not item or item.user_id != user_id:
        return jsonify({"success": False, "message": "Knowledge item not found"}), 404
    return jsonify({"success": True, "item": item.to_dict()}), 200


@knowledge_bp.route("/items/<int:item_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_item(item_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    item = db.session.get(KnowledgeItem, item_id)
    if not item or item.user_id != user_id:
        return jsonify({"success": False, "message": "Knowledge item not found"}), 404

    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400

    if "title" in data:
        if not isinstance(data["title"], str) or not data["title"].strip():
            return jsonify({"success": False, "message": "Title cannot be empty"}), 400
        item.title = data["title"].strip()[:200]
    if "content" in data:
        if data["content"] is None:
            item.content = None
        elif isinstance(data["content"], str):
            item.content = data["content"].strip()[:20000] or None
        else:
            return jsonify({"success": False, "message": "Content must be a string"}), 400
    if "collection_id" in data:
        cid, col_err = _validate_user_collection(user_id, data.get("collection_id"))
        if col_err:
            return jsonify({"success": False, "message": col_err[0]}), col_err[1]
        item.collection_id = cid
    if "tags" in data:
        item.tags = _resolve_user_tags(user_id, data.get("tags"))

    db.session.commit()
    return jsonify({"success": True, "item": item.to_dict()}), 200


@knowledge_bp.route("/items/<int:item_id>", methods=["DELETE"])
@jwt_required()
def delete_item(item_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    item = db.session.get(KnowledgeItem, item_id)
    if not item or item.user_id != user_id:
        return jsonify({"success": False, "message": "Knowledge item not found"}), 404
    db.session.delete(item)
    db.session.commit()
    return jsonify({"success": True, "message": "Knowledge item removed"}), 200


@knowledge_bp.route("/items/<int:item_id>/convert-task", methods=["POST"])
@jwt_required()
def convert_item_to_task(item_id):
    """Convert a knowledge item into a Batch 1 Task while preventing duplicates."""
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    item = db.session.get(KnowledgeItem, item_id)
    if not item or item.user_id != user_id:
        return jsonify({"success": False, "message": "Knowledge item not found"}), 404

    if item.converted_task_id:
        existing_task = db.session.get(Task, item.converted_task_id)
        if existing_task:
            return jsonify({
                "success": False,
                "message": "This item has already been converted to a task.",
                "task": existing_task.to_dict(),
            }), 409

    data = _get_json_dict() or {}
    priority = str(data.get("priority") or "medium").strip().lower()
    if priority not in TASK_PRIORITIES:
        priority = "medium"

    due_at = None
    raw_due = data.get("due_at")
    if isinstance(raw_due, str) and raw_due.strip():
        iso = raw_due.strip()
        if iso.endswith("Z"):
            iso = iso[:-1] + "+00:00"
        try:
            due_at = datetime.fromisoformat(iso)
            if due_at.tzinfo is None:
                due_at = due_at.replace(tzinfo=timezone.utc)
            due_at = due_at.astimezone(timezone.utc)
        except ValueError:
            return jsonify({"success": False, "message": "Invalid due_at format"}), 400

    task = Task(
        title=(data.get("title") or item.title).strip()[:200],
        description=item.content,
        priority=priority,
        status="todo",
        source_type="knowledge",
        due_at=due_at,
        created_by=user_id,
        assigned_to_user_id=user_id,
        conversation_id=item.conversation_id,
        message_id=item.message_id,
    )
    db.session.add(task)
    db.session.flush()
    item.converted_task_id = task.id
    db.session.commit()

    return jsonify({
        "success": True,
        "message": "Converted to task successfully",
        "task": task.to_dict(),
        "item": item.to_dict(),
    }), 201


@knowledge_bp.route("/collections", methods=["GET"])
@jwt_required()
def list_collections():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    cols = (
        KnowledgeCollection.query.filter_by(user_id=user_id)
        .order_by(KnowledgeCollection.name.asc())
        .all()
    )
    counts = dict(
        db.session.query(KnowledgeItem.collection_id, func.count(KnowledgeItem.id))
        .filter(
            KnowledgeItem.user_id == user_id,
            KnowledgeItem.collection_id.isnot(None),
        )
        .group_by(KnowledgeItem.collection_id)
        .all()
    )
    return jsonify({
        "success": True,
        "collections": [c.to_dict(item_count=int(counts.get(c.id, 0))) for c in cols],
    }), 200


@knowledge_bp.route("/collections", methods=["POST"])
@jwt_required()
def create_collection():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    data = _get_json_dict()
    if data is None:
        return jsonify({"success": False, "message": "Invalid request data"}), 400
    name = (data.get("name") or "").strip()[:100]
    if not name:
        return jsonify({"success": False, "message": "Collection name is required"}), 400
    if KnowledgeCollection.query.filter_by(user_id=user_id, name=name).first():
        return jsonify({"success": False, "message": "Collection name already exists"}), 409

    col = KnowledgeCollection(
        user_id=user_id,
        name=name,
        description=(data.get("description") or "").strip()[:400] or None,
        color=(data.get("color") or "#8B5CF6").strip()[:20],
    )
    db.session.add(col)
    db.session.commit()
    return jsonify({"success": True, "collection": col.to_dict(item_count=0)}), 201


@knowledge_bp.route("/collections/<int:collection_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_collection(collection_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    col = db.session.get(KnowledgeCollection, collection_id)
    if not col or col.user_id != user_id:
        return jsonify({"success": False, "message": "Collection not found"}), 404
    data = _get_json_dict() or {}
    if "name" in data:
        new_name = (data.get("name") or "").strip()[:100]
        if not new_name:
            return jsonify({"success": False, "message": "Collection name cannot be empty"}), 400
        dup = KnowledgeCollection.query.filter(
            KnowledgeCollection.user_id == user_id,
            KnowledgeCollection.name == new_name,
            KnowledgeCollection.id != col.id,
        ).first()
        if dup:
            return jsonify({"success": False, "message": "Collection name already exists"}), 409
        col.name = new_name
    if "description" in data:
        col.description = (data.get("description") or "").strip()[:400] or None
    if "color" in data and isinstance(data.get("color"), str):
        col.color = data["color"].strip()[:20] or "#8B5CF6"
    db.session.commit()
    return jsonify({"success": True, "collection": col.to_dict()}), 200


@knowledge_bp.route("/collections/<int:collection_id>", methods=["DELETE"])
@jwt_required()
def delete_collection(collection_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    col = db.session.get(KnowledgeCollection, collection_id)
    if not col or col.user_id != user_id:
        return jsonify({"success": False, "message": "Collection not found"}), 404
    db.session.delete(col)
    db.session.commit()
    return jsonify({"success": True, "message": "Collection deleted"}), 200


@knowledge_bp.route("/tags", methods=["GET"])
@jwt_required()
def list_tags():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    tags = KnowledgeTag.query.filter_by(user_id=user_id).order_by(KnowledgeTag.name.asc()).all()
    return jsonify({"success": True, "tags": [t.to_dict() for t in tags]}), 200


@knowledge_bp.route("/tags", methods=["POST"])
@jwt_required()
def create_tag():
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    data = _get_json_dict() or {}
    name = (data.get("name") or "").strip().lower()[:50]
    if not name:
        return jsonify({"success": False, "message": "Tag name is required"}), 400
    existing = KnowledgeTag.query.filter_by(user_id=user_id, name=name).first()
    if existing:
        return jsonify({"success": True, "tag": existing.to_dict(), "duplicate": True}), 200
    tag = KnowledgeTag(user_id=user_id, name=name)
    db.session.add(tag)
    db.session.commit()
    return jsonify({"success": True, "tag": tag.to_dict()}), 201


@knowledge_bp.route("/tags/<int:tag_id>", methods=["DELETE"])
@jwt_required()
def delete_tag(tag_id):
    user_id, auth_err = _get_active_user_id()
    if auth_err:
        return auth_err
    tag = db.session.get(KnowledgeTag, tag_id)
    if not tag or tag.user_id != user_id:
        return jsonify({"success": False, "message": "Tag not found"}), 404
    db.session.delete(tag)
    db.session.commit()
    return jsonify({"success": True, "message": "Tag deleted"}), 200
