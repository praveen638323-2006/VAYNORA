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

    def __repr__(self):
        return f"<Conversation {self.id}>"
