from datetime import datetime, timezone

from extensions import db


class PersonalChatSecurity(db.Model):
    """
    Independent per-user Personal Chat password protection configuration.
    Completely separate from ArchiveVaultSecurity.
    """

    __tablename__ = "personal_chat_security"
    __table_args__ = (
        db.UniqueConstraint("user_id", name="uq_personal_chat_security_user"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    password_hash = db.Column(db.String(255), nullable=False)
    auto_lock_minutes = db.Column(db.Integer, nullable=False, default=15, server_default="15")
    failed_attempts = db.Column(db.Integer, nullable=False, default=0, server_default="0")
    global_lock_enabled = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    lockout_until = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    def to_public_dict(self):
        # NEVER expose password_hash or salts!
        return {
            "is_configured": True,
            "global_lock_enabled": bool(self.global_lock_enabled),
            "auto_lock_minutes": self.auto_lock_minutes,
            "lockout_until": self.lockout_until.isoformat() if self.lockout_until else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class PersonalChatSession(db.Model):
    """Short-lived server-validated Personal Chat unlock session."""

    __tablename__ = "personal_chat_sessions"
    __table_args__ = (
        db.Index("ix_personal_chat_sessions_user", "user_id", "revoked"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    token_hash = db.Column(db.String(64), unique=True, nullable=False, index=True)
    expires_at = db.Column(db.DateTime(timezone=True), nullable=False)
    last_activity_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    revoked = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
