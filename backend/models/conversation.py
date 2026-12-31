from datetime import datetime, timezone

from extensions import db



class Conversation(db.Model):

    __tablename__ = "conversations"

    # Primary Key
    id = db.Column(
        db.Integer,
        primary_key=True
    )

    # Conversation Information
    name = db.Column(
        db.String(100),
        nullable=True
    )

    conversation_type = db.Column(
        db.String(20),
        nullable=False,
        default="personal"
    )

    # Group Conversation Creator
    created_by = db.Column(
        db.Integer,
        db.ForeignKey("users.id"),
        nullable=False,
        index=True
    )

    # Business Workspace Scope (NULL = personal/group chat)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE", name="fk_conversations_workspace_id"),
        nullable=True,
        index=True
    )

    # Conversation Creation Date
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        index=True
    )

    # Last Activity Timestamp
    last_message_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True,
        index=True
    )

    # Disappearing Messages TTL in seconds (NULL/0 = Off)
    disappearing_seconds = db.Column(
        db.Integer,
        nullable=True,
        default=None
    )

    # Group Management metadata & permissions (nullable/safe defaults for existing rows)
    description = db.Column(
        db.Text,
        nullable=True
    )

    avatar_url = db.Column(
        db.String(500),
        nullable=True
    )

    send_messages_policy = db.Column(
        db.String(20),
        nullable=False,
        default="all",
        server_default="all"
    )

    edit_info_policy = db.Column(
        db.String(20),
        nullable=False,
        default="admins",
        server_default="admins"
    )

    invite_policy = db.Column(
        db.String(20),
        nullable=False,
        default="admins",
        server_default="admins"
    )

    # Relationships
    members = db.relationship(
        "ConversationMember",
        back_populates="conversation",
        cascade="all, delete-orphan"
    )

    messages = db.relationship(
        "Message",
        back_populates="conversation",
        cascade="all, delete-orphan"
    )

    creator = db.relationship(
        "User",
        foreign_keys=[created_by]
    )

    workspace = db.relationship(
        "Workspace",
        back_populates="conversations"
    )

    def __repr__(self):
        return f"<Conversation {self.id}>"
