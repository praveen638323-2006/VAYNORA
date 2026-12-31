from datetime import datetime, timezone

from extensions import db


class ConversationMember(db.Model):
    __tablename__ = "conversation_members"

    __table_args__ = (
        db.UniqueConstraint(
            "conversation_id",
            "user_id",
            name="uq_conversation_member"
        ),
        db.Index("ix_conversation_members_user_conv", "user_id", "conversation_id"),
    )

    # Primary Key
    id = db.Column(
        db.Integer,
        primary_key=True
    )

    # Foreign Keys
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False
    )

    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False
    )

    # Member Role
    role = db.Column(
        db.String(20),
        nullable=False,
        default="member"
    )

    # Joined Date
    joined_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )

    # Read Cursor
    last_read_message_id = db.Column(
        db.Integer,
        nullable=True
    )

    last_read_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True
    )

    # Per-user notification mute preference
    is_muted = db.Column(
        db.Boolean,
        nullable=False,
        default=False,
        server_default=db.false()
    )

    # Per-user conversation archive preference
    is_archived = db.Column(
        db.Boolean,
        nullable=False,
        default=False,
        server_default=db.false()
    )

    archived_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True
    )

    # Per-user Unified Lock Vault individual chat lock
    is_locked = db.Column(
        db.Boolean,
        nullable=False,
        default=False,
        server_default=db.false()
    )

    locked_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True
    )

    # Per-user, per-conversation chat background preference (JSON)
    chat_background_json = db.Column(
        db.Text,
        nullable=True
    )

    # Relationships
    conversation = db.relationship(
        "Conversation",
        back_populates="members"
    )

    user = db.relationship(
        "User",
        backref="conversation_memberships"
    )

    def __repr__(self):
        return f"<ConversationMember user={self.user_id}>"
