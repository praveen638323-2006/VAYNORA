
from datetime import datetime, timezone

from extensions import db


class SavedMessage(db.Model):
    __tablename__ = "saved_messages"

    __table_args__ = (
        db.UniqueConstraint(
            "message_id",
            "user_id",
            name="uq_saved_message_user"
        ),
        db.Index(
            "ix_saved_messages_user",
            "user_id"
        ),
    )

    id = db.Column(db.Integer, primary_key=True)

    message_id = db.Column(
        db.Integer,
        db.ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False
    )

    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False
    )

    saved_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )

    message = db.relationship(
        "Message",
        back_populates="saved_entries"
    )

    user = db.relationship("User")

    def __repr__(self):
        return f"<SavedMessage message={self.message_id} user={self.user_id}>"
