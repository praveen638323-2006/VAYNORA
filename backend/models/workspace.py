from datetime import datetime, timezone

import sqlalchemy as sa

from extensions import db


class Workspace(db.Model):
    __tablename__ = "workspaces"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    slug = db.Column(db.String(140), unique=True, nullable=False, index=True)
    description = db.Column(db.Text, nullable=True)
    industry = db.Column(db.String(80), nullable=True)
    business_email = db.Column(db.String(120), nullable=True)
    website = db.Column(db.String(255), nullable=True)
    timezone = db.Column(
        db.String(64),
        nullable=False,
        default="UTC",
        server_default="UTC",
    )

    # Workspace Settings (RBAC & channel defaults)
    default_member_role = db.Column(
        db.String(30),
        nullable=False,
        default="member",
        server_default="member",
    )
    allow_member_channel_creation = db.Column(
        db.Boolean,
        nullable=False,
        default=True,
        server_default=sa.true(),
    )
    require_approval_for_external = db.Column(
        db.Boolean,
        nullable=False,
        default=False,
        server_default=sa.false(),
    )

    owner_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id"),
        nullable=False,
        index=True,
    )
    is_active = db.Column(
        db.Boolean,
        nullable=False,
        default=True,
        server_default=sa.true(),
    )
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True,
    )

    owner = db.relationship("User", foreign_keys=[owner_id], back_populates="owned_workspaces")
    members = db.relationship(
        "WorkspaceMember",
        back_populates="workspace",
        cascade="all, delete-orphan",
    )
    conversations = db.relationship(
        "Conversation",
        back_populates="workspace",
        cascade="all, delete-orphan",
    )

    def __repr__(self):
        return f"<Workspace {self.id} {self.slug}>"
