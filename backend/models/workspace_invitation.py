from datetime import datetime, timezone

from extensions import db


class WorkspaceInvitation(db.Model):
    __tablename__ = "workspace_invitations"

    __table_args__ = (
        db.Index("ix_workspace_invitations_ws_status", "workspace_id", "status"),
        db.Index("ix_workspace_invitations_email_status", "email", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    email = db.Column(db.String(120), nullable=False, index=True)
    invited_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    invited_by = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    role = db.Column(
        db.String(30),
        nullable=False,
        default="member",
        server_default="member",
    )
    token = db.Column(db.String(64), unique=True, nullable=False, index=True)
    token_hash = db.Column(db.String(64), unique=True, nullable=True, index=True)
    status = db.Column(
        db.String(20),
        nullable=False,
        default="pending",
        server_default="pending",
    )
    message = db.Column(db.String(300), nullable=True)
    expires_at = db.Column(db.DateTime(timezone=True), nullable=False)
    responded_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at = db.Column(db.DateTime(timezone=True), nullable=True)

    workspace = db.relationship("Workspace", backref=db.backref("invitations", cascade="all, delete-orphan"))
    inviter = db.relationship("User", foreign_keys=[invited_by])
    invited_user = db.relationship("User", foreign_keys=[invited_user_id])

    def __repr__(self):
        return f"<WorkspaceInvitation id={self.id} ws={self.workspace_id} email={self.email} status={self.status}>"
