from datetime import datetime, timezone

from extensions import db


class MessageHidden(db.Model):
    """Per-user hidden message marker for 'Delete for Me' isolation."""

    __tablename__ = "message_hidden"
    __table_args__ = (
        db.UniqueConstraint("message_id", "user_id", name="uq_message_hidden_user"),
        db.Index("ix_message_hidden_user_id", "user_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    message_id = db.Column(
        db.Integer,
        db.ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    hidden_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    message = db.relationship("Message", backref=db.backref("hidden_entries", cascade="all, delete-orphan"))
    user = db.relationship("User")

    def __repr__(self):
        return f"<MessageHidden msg={self.message_id} user={self.user_id}>"
