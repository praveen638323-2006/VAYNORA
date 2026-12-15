from datetime import datetime, timezone
from extensions import db


class Message(db.Model):
    __tablename__ = "messages"

    __table_args__ = (
        db.Index("ix_messages_conv_created_id", "conversation_id", "created_at", "id"),
    )

    id = db.Column(db.Integer, primary_key=True)

    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id"),
        nullable=False
    )

    sender_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id"),
        nullable=False,
        index=True
    )

    content = db.Column(db.Text, nullable=False)

    message_type = db.Column(
        db.String(20),
        nullable=False,
        default="text"
    )

    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )

    updated_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True
    )

    conversation = db.relationship(
        "Conversation",
        back_populates="messages"
    )

    sender = db.relationship(
        "User",
        foreign_keys=[sender_id]
    )

    def __repr__(self):
        return f"<Message {self.id}>"