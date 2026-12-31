
from datetime import datetime, timezone

from extensions import db


class MessageReaction(db.Model):
    __tablename__ = "message_reactions"

    __table_args__ = (
        db.UniqueConstraint(
            "message_id",
            "user_id",
            "emoji",
            name="uq_message_reaction_user_emoji"
        ),
        db.Index(
            "ix_message_reactions_message",
            "message_id"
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

    emoji = db.Column(
        db.String(32),
        nullable=False
    )

    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )

    message = db.relationship(
        "Message",
        back_populates="reactions"
    )

    user = db.relationship("User")

    def __repr__(self):
        return f"<MessageReaction message={self.message_id} user={self.user_id}>"
