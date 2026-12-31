from datetime import datetime, timezone

from extensions import db


class UserSession(db.Model):
    __tablename__ = "user_sessions"

    __table_args__ = (
        db.Index("ix_user_sessions_user_revoked", "user_id", "revoked_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    session_id = db.Column(db.String(64), unique=True, nullable=False, index=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    refresh_jti_hash = db.Column(db.String(64), nullable=True, index=True)
    refresh_family_id = db.Column(db.String(64), nullable=False, index=True)
    device_label = db.Column(db.String(160), nullable=True)
    ip_address = db.Column(db.String(64), nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    last_used_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=True,
    )
    expires_at = db.Column(db.DateTime(timezone=True), nullable=False)
    revoked_at = db.Column(db.DateTime(timezone=True), nullable=True)
    revoked_reason = db.Column(db.String(64), nullable=True)

    user = db.relationship(
        "User",
        backref=db.backref("sessions", cascade="all, delete-orphan"),
    )

    def __repr__(self):
        return f"<UserSession sid={self.session_id} user_id={self.user_id} revoked={self.revoked_at is not None}>"
