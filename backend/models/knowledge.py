from datetime import datetime, timezone

from extensions import db

KNOWLEDGE_ITEM_TYPES = ("note", "message", "document")

knowledge_item_tags = db.Table(
    "knowledge_item_tags",
    db.Column(
        "item_id",
        db.Integer,
        db.ForeignKey("knowledge_items.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    db.Column(
        "tag_id",
        db.Integer,
        db.ForeignKey("knowledge_tags.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)


class KnowledgeCollection(db.Model):
    """User-owned folder/collection inside VAYNORA Knowledge Space."""

    __tablename__ = "knowledge_collections"
    __table_args__ = (
        db.UniqueConstraint("user_id", "name", name="uq_knowledge_collections_user_name"),
        db.Index("ix_knowledge_collections_user_id", "user_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name = db.Column(db.String(100), nullable=False)
    description = db.Column(db.String(400), nullable=True)
    color = db.Column(db.String(20), nullable=True, default="#8B5CF6")
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    user = db.relationship("User")

    def to_dict(self, item_count=None):
        payload = {
            "id": self.id,
            "user_id": self.user_id,
            "name": self.name,
            "description": self.description,
            "color": self.color,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
        if item_count is not None:
            payload["item_count"] = item_count
        return payload


class KnowledgeTag(db.Model):
    """User-owned reusable tag inside VAYNORA Knowledge Space."""

    __tablename__ = "knowledge_tags"
    __table_args__ = (
        db.UniqueConstraint("user_id", "name", name="uq_knowledge_tags_user_name"),
        db.Index("ix_knowledge_tags_user_id", "user_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name = db.Column(db.String(50), nullable=False)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    user = db.relationship("User")

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class KnowledgeItem(db.Model):
    """Private knowledge item: note, saved message reference, or saved document reference."""

    __tablename__ = "knowledge_items"
    __table_args__ = (
        db.Index("ix_knowledge_items_user_type", "user_id", "item_type"),
        db.Index("ix_knowledge_items_user_collection", "user_id", "collection_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_type = db.Column(db.String(20), nullable=False, default="note")
    title = db.Column(db.String(200), nullable=False)
    content = db.Column(db.Text, nullable=True)

    collection_id = db.Column(
        db.Integer,
        db.ForeignKey("knowledge_collections.id", ondelete="SET NULL"),
        nullable=True,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="SET NULL"),
        nullable=True,
    )
    message_id = db.Column(
        db.Integer,
        db.ForeignKey("messages.id", ondelete="SET NULL"),
        nullable=True,
    )
    converted_task_id = db.Column(
        db.Integer,
        db.ForeignKey("tasks.id", ondelete="SET NULL"),
        nullable=True,
    )

    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    user = db.relationship("User")
    collection = db.relationship("KnowledgeCollection", backref=db.backref("items", lazy="dynamic"))
    tags = db.relationship(
        "KnowledgeTag",
        secondary=knowledge_item_tags,
        lazy="selectin",
        backref=db.backref("items", lazy="dynamic"),
    )
    converted_task = db.relationship("Task", foreign_keys=[converted_task_id])

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "item_type": self.item_type,
            "title": self.title,
            "content": self.content,
            "collection_id": self.collection_id,
            "collection_name": self.collection.name if self.collection else None,
            "conversation_id": self.conversation_id,
            "message_id": self.message_id,
            "converted_task_id": self.converted_task_id,
            "tags": [t.to_dict() for t in (self.tags or [])],
            "attachment_download_url": (
                f"/conversations/{self.conversation_id}/messages/{self.message_id}/attachment"
                if self.item_type == "document" and self.conversation_id and self.message_id
                else None
            ),
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
