from datetime import datetime, timezone

from extensions import db


class MessageReminder(db.Model):
    """Private per-user reminder linked to an authorized message."""

    __tablename__ = "message_reminders"
    __table_args__ = (
        db.Index("ix_message_reminders_user_status_due", "user_id", "status", "remind_at"),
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
        index=True,
    )
    message_id = db.Column(
        db.Integer,
        db.ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    note = db.Column(db.String(300), nullable=True)
    remind_at = db.Column(db.DateTime(timezone=True), nullable=False)
    status = db.Column(
        db.String(20),
        nullable=False,
        default="pending",
        server_default="pending",
    )
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    completed_at = db.Column(db.DateTime(timezone=True), nullable=True)

    user = db.relationship("User")
    message = db.relationship("Message")
    conversation = db.relationship("Conversation")

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "conversation_id": self.conversation_id,
            "message_id": self.message_id,
            "note": self.note,
            "remind_at": self.remind_at.isoformat() if self.remind_at else None,
            "status": self.status,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "completed_at": self.completed_at.isoformat() if self.completed_at else None,
        }

    def __repr__(self):
        return f"<MessageReminder id={self.id} user={self.user_id} msg={self.message_id}>"
