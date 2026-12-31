from datetime import datetime, timezone

from extensions import db


class WorkspaceActivity(db.Model):
    __tablename__ = "workspace_activities"

    __table_args__ = (
        db.Index("ix_workspace_activities_ws_created", "workspace_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    actor_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    target_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    action = db.Column(db.String(60), nullable=False, index=True)
    details = db.Column(db.Text, nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        index=True,
    )

    workspace = db.relationship("Workspace", backref=db.backref("activities", cascade="all, delete-orphan"))
    actor = db.relationship("User", foreign_keys=[actor_id])
    target_user = db.relationship("User", foreign_keys=[target_user_id])

    def __repr__(self):
        return f"<WorkspaceActivity id={self.id} ws={self.workspace_id} action={self.action}>"
