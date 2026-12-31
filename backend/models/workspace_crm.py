from datetime import datetime, timezone

from extensions import db

CUSTOMER_STATUSES = ("active", "lead", "vip", "inactive")
CUSTOMER_PRIORITIES = ("low", "medium", "high", "urgent")
AVAILABILITY_STATUSES = ("online", "away", "busy", "offline")


class WorkspaceCustomer(db.Model):
    """Workspace-scoped customer CRM profile."""

    __tablename__ = "workspace_customers"
    __table_args__ = (
        db.Index("ix_ws_customers_ws_status", "workspace_id", "status"),
        db.Index("ix_ws_customers_ws_email", "workspace_id", "email"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    full_name = db.Column(db.String(140), nullable=False)
    email = db.Column(db.String(140), nullable=True)
    phone = db.Column(db.String(40), nullable=True)
    company = db.Column(db.String(140), nullable=True)
    notes = db.Column(db.Text, nullable=True)
    status = db.Column(db.String(20), nullable=False, default="active", server_default="active")
    priority = db.Column(db.String(20), nullable=False, default="medium", server_default="medium")
    created_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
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

    creator = db.relationship("User", foreign_keys=[created_by_id])

    def to_dict(self):
        return {
            "id": self.id,
            "workspace_id": self.workspace_id,
            "full_name": self.full_name,
            "email": self.email,
            "phone": self.phone,
            "company": self.company,
            "notes": self.notes,
            "status": self.status,
            "priority": self.priority,
            "created_by_id": self.created_by_id,
            "created_by_name": self.creator.full_name if self.creator else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class WorkspaceTag(db.Model):
    """Custom workspace-level label for conversations."""

    __tablename__ = "workspace_tags"
    __table_args__ = (
        db.UniqueConstraint("workspace_id", "name", name="uq_ws_tag_workspace_name"),
        db.Index("ix_ws_tags_workspace", "workspace_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
    )
    name = db.Column(db.String(40), nullable=False)
    color = db.Column(db.String(24), nullable=False, default="#8b5cf6", server_default="#8b5cf6")
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    def to_dict(self):
        return {
            "id": self.id,
            "workspace_id": self.workspace_id,
            "name": self.name,
            "color": self.color,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class WorkspaceConversationTag(db.Model):
    """Join table assigning custom workspace tags to business conversations."""

    __tablename__ = "workspace_conversation_tags"
    __table_args__ = (
        db.UniqueConstraint("conversation_id", "tag_id", name="uq_ws_conv_tag"),
        db.Index("ix_ws_conv_tags_ws_tag", "workspace_id", "tag_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tag_id = db.Column(
        db.Integer,
        db.ForeignKey("workspace_tags.id", ondelete="CASCADE"),
        nullable=False,
    )
    added_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    tag = db.relationship("WorkspaceTag")
