from datetime import datetime, timezone

from extensions import db


class BlockedUser(db.Model):
    """Per-user contact block list entry."""

    __tablename__ = "blocked_users"
    __table_args__ = (
        db.UniqueConstraint("blocker_id", "blocked_id", name="uq_blocked_user_pair"),
        db.CheckConstraint("blocker_id != blocked_id", name="ck_blocked_user_not_self"),
        db.Index("ix_blocked_users_blocker", "blocker_id"),
        db.Index("ix_blocked_users_blocked", "blocked_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    blocker_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    blocked_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    blocker = db.relationship("User", foreign_keys=[blocker_id])
    blocked = db.relationship("User", foreign_keys=[blocked_id])

    def to_dict(self):
        return {
            "id": self.id,
            "blocker_id": self.blocker_id,
            "blocked_id": self.blocked_id,
            "blocked_user": {
                "id": self.blocked.id,
                "full_name": self.blocked.full_name,
                "email": self.blocked.email,
                "profile_picture": self.blocked.profile_picture,
                "bio": getattr(self.blocked, "bio", None),
            }
            if self.blocked
            else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
