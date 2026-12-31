from datetime import datetime, timezone

from extensions import db

TASK_STATUSES = ("todo", "in_progress", "done", "cancelled")
TASK_PRIORITIES = ("low", "medium", "high", "urgent")


class Task(db.Model):
    """Reusable task core shared by personal chat, Knowledge Space, and Business Workspace."""

    __tablename__ = "tasks"
    __table_args__ = (
        db.Index("ix_tasks_creator_status", "created_by", "status"),
        db.Index("ix_tasks_assignee_status", "assigned_to_user_id", "status"),
        db.Index("ix_tasks_workspace_status", "workspace_id", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text, nullable=True)
    status = db.Column(
        db.String(20),
        nullable=False,
        default="todo",
        server_default="todo",
    )
    priority = db.Column(
        db.String(20),
        nullable=False,
        default="medium",
        server_default="medium",
    )
    source_type = db.Column(
        db.String(30),
        nullable=False,
        default="manual",
        server_default="manual",
    )
    due_at = db.Column(db.DateTime(timezone=True), nullable=True)
    completed_at = db.Column(db.DateTime(timezone=True), nullable=True)

    created_by = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    assigned_to_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=True,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="SET NULL"),
        nullable=True,
    )
    message_id = db.Column(
        db.Integer,
        db.ForeignKey("messages.id", ondelete="SET NULL"),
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

    creator = db.relationship("User", foreign_keys=[created_by])
    assignee = db.relationship("User", foreign_keys=[assigned_to_user_id])
    workspace = db.relationship("Workspace")
    conversation = db.relationship("Conversation")
    message = db.relationship("Message")

    def to_dict(self):
        return {
            "id": self.id,
            "title": self.title,
            "description": self.description,
            "status": self.status,
            "priority": self.priority,
            "source_type": self.source_type,
            "due_at": self.due_at.isoformat() if self.due_at else None,
            "completed_at": self.completed_at.isoformat() if self.completed_at else None,
            "created_by": self.created_by,
            "created_by_name": self.creator.full_name if self.creator else None,
            "assigned_to_user_id": self.assigned_to_user_id,
            "assigned_to_name": self.assignee.full_name if self.assignee else None,
            "workspace_id": self.workspace_id,
            "conversation_id": self.conversation_id,
            "message_id": self.message_id,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }

    def __repr__(self):
        return f"<Task id={self.id} status={self.status}>"
