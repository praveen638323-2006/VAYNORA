from datetime import datetime, timezone
from extensions import db


class MessageReceipt(db.Model):
    __tablename__ = "message_receipts"

    __table_args__ = (
        db.UniqueConstraint(
            "message_id",
            "user_id",
            name="uq_message_receipt_user",
        ),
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
        index=True,
    )

    delivered_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True,
    )

    read_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True,
    )

    message = db.relationship(
        "Message",
        backref=db.backref("receipts", cascade="all, delete-orphan"),
    )

    user = db.relationship("User")

    def __repr__(self):
        return f"<MessageReceipt msg={self.message_id} user={self.user_id}>"
