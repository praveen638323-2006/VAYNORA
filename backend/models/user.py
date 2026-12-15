from datetime import datetime, timezone

from werkzeug.security import generate_password_hash, check_password_hash

from extensions import db


class User(db.Model):

    __tablename__ = "users"

    # Primary Key
    id = db.Column(
        db.Integer,
        primary_key=True
    )

    # User Information
    full_name = db.Column(
        db.String(100),
        nullable=False
    )

    email = db.Column(
        db.String(120),
        unique=True,
        nullable=False,
        index=True
    )

    password_hash = db.Column(
        db.String(255),
        nullable=False
    )

    profile_picture = db.Column(
        db.String(255),
        nullable=True
    )

    # Account Status
    is_active = db.Column(
        db.Boolean,
        default=True,
        nullable=False
    )

    # Account Creation Date
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )

    # Presence Last-Seen Timestamp
    last_seen_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True
    )

    # Password Hashing
    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    # Password Verification
    def check_password(self, password):
        return check_password_hash(
            self.password_hash,
            password
        )

    def __repr__(self):
        return f"<User {self.email}>"