from datetime import datetime, timezone

from extensions import db

DEFAULT_ARCHIVE_CATEGORIES = (
    ("Personal", "#8b5cf6"),
    ("Business", "#22d3ee"),
    ("Important", "#f59e0b"),
    ("Completed", "#22c55e"),
    ("Follow-up", "#ec4899"),
)


class ArchiveCategory(db.Model):
    """Per-user Smart Archive Vault category (default + custom)."""

    __tablename__ = "archive_categories"
    __table_args__ = (
        db.UniqueConstraint("user_id", "name", name="uq_archive_category_user_name"),
        db.Index("ix_archive_categories_user", "user_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name = db.Column(db.String(60), nullable=False)
    color = db.Column(db.String(24), nullable=False, default="#8b5cf6", server_default="#8b5cf6")
    is_default = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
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

    def to_dict(self, count=None):
        payload = {
            "id": self.id,
            "user_id": self.user_id,
            "name": self.name,
            "color": self.color,
            "is_default": bool(self.is_default),
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
        if count is not None:
            payload["conversation_count"] = int(count)
        return payload


class ArchiveConversationMeta(db.Model):
    """Per-user category assignment for archived conversations."""

    __tablename__ = "archive_conversation_meta"
    __table_args__ = (
        db.UniqueConstraint("user_id", "conversation_id", name="uq_archive_meta_user_conv"),
        db.Index("ix_archive_meta_user_cat", "user_id", "category_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
    )
    category_id = db.Column(
        db.Integer,
        db.ForeignKey("archive_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    updated_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    category = db.relationship("ArchiveCategory")


class ArchiveEvent(db.Model):
    """Real audit history for archive, category change, and restore events."""

    __tablename__ = "archive_events"
    __table_args__ = (
        db.Index("ix_archive_events_user_created", "user_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=True,
    )
    actor_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    action = db.Column(db.String(40), nullable=False)
    details = db.Column(db.String(255), nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    actor = db.relationship("User", foreign_keys=[actor_id])

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "conversation_id": self.conversation_id,
            "actor_id": self.actor_id,
            "actor_name": self.actor.full_name if self.actor else "System",
            "action": self.action,
            "details": self.details,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
