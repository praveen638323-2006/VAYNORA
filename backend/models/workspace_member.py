from datetime import datetime, timezone

from extensions import db


class WorkspaceMember(db.Model):
    __tablename__ = "workspace_members"

    __table_args__ = (
        db.UniqueConstraint(
            "workspace_id",
            "user_id",
            name="uq_workspace_member",
        ),
        db.Index("ix_workspace_members_user_ws", "user_id", "workspace_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    role = db.Column(
        db.String(30),
        nullable=False,
        default="member",
        server_default="member",
    )
    status = db.Column(
        db.String(20),
        nullable=False,
        default="active",
        server_default="active",
    )
    availability_status = db.Column(
        db.String(20),
        nullable=False,
        default="online",
        server_default="online",
    )
    joined_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = db.Column(
        db.DateTime(timezone=True),
        nullable=True,
    )

    workspace = db.relationship("Workspace", back_populates="members")
    user = db.relationship("User", back_populates="workspace_memberships")

    def __repr__(self):
        return f"<WorkspaceMember ws={self.workspace_id} user={self.user_id} role={self.role}>"
