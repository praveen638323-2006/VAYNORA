from datetime import datetime, timezone

from extensions import db


class WorkspaceResponseTemplate(db.Model):
    """Reusable workspace-scoped canned response template."""

    __tablename__ = "workspace_response_templates"
    __table_args__ = (
        db.Index("ix_ws_templates_ws_category", "workspace_id", "category"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title = db.Column(db.String(120), nullable=False)
    category = db.Column(db.String(60), nullable=False, default="General", server_default="General")
    shortcut = db.Column(db.String(40), nullable=True)
    body = db.Column(db.Text, nullable=False)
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
            "title": self.title,
            "category": self.category,
            "shortcut": self.shortcut,
            "body": self.body,
            "created_by_id": self.created_by_id,
            "created_by_name": self.creator.full_name if self.creator else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
