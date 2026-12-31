from datetime import datetime, timezone

from extensions import db


class ArchiveVaultSecurity(db.Model):
    """Per-user Secure Archive Vault PIN configuration and lockout state."""

    __tablename__ = "archive_vault_security"
    __table_args__ = (
        db.UniqueConstraint("user_id", name="uq_archive_vault_security_user"),
        db.CheckConstraint("pin_length IN (4, 6)", name="ck_vault_pin_length"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    pin_hash = db.Column(db.String(255), nullable=False)
    pin_length = db.Column(db.Integer, nullable=False, default=4, server_default="4")
    auto_lock_minutes = db.Column(db.Integer, nullable=False, default=5, server_default="5")
    failed_attempts = db.Column(db.Integer, nullable=False, default=0, server_default="0")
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
        # NEVER expose pin_hash or salts!
        return {
            "is_configured": True,
            "pin_length": self.pin_length,
            "auto_lock_minutes": self.auto_lock_minutes,
            "lockout_until": self.lockout_until.isoformat() if self.lockout_until else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class ArchiveVaultSession(db.Model):
    """Short-lived server-validated Secure Archive Vault unlock session."""

    __tablename__ = "archive_vault_sessions"
    __table_args__ = (
        db.Index("ix_archive_vault_sessions_user", "user_id", "revoked"),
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
