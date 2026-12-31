from datetime import datetime, timezone

from extensions import db

INBOX_STATUSES = ("open", "pending", "resolved", "closed")
INBOX_PRIORITIES = ("low", "medium", "high", "urgent")
APPROVAL_STATUSES = ("pending", "approved", "rejected")


class WorkspaceConversationState(db.Model):
    """Smart Inbox metadata (status, priority, assignee) scoped to a workspace conversation."""

    __tablename__ = "workspace_conversation_states"
    __table_args__ = (
        db.UniqueConstraint("conversation_id", name="uq_ws_conv_state_conversation"),
        db.Index("ix_ws_conv_state_ws_status", "workspace_id", "status"),
        db.Index("ix_ws_conv_state_ws_assignee", "workspace_id", "assigned_to_user_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    assigned_to_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    assigned_by_user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    customer_id = db.Column(
        db.Integer,
        db.ForeignKey("workspace_customers.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status = db.Column(
        db.String(20),
        nullable=False,
        default="open",
        server_default="open",
    )
    priority = db.Column(
        db.String(20),
        nullable=False,
        default="medium",
        server_default="medium",
    )
    first_response_at = db.Column(db.DateTime(timezone=True), nullable=True)
    resolved_at = db.Column(db.DateTime(timezone=True), nullable=True)
    updated_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    workspace = db.relationship("Workspace")
    conversation = db.relationship("Conversation")
    assignee = db.relationship("User", foreign_keys=[assigned_to_user_id])
    assigned_by = db.relationship("User", foreign_keys=[assigned_by_user_id])
    customer = db.relationship("WorkspaceCustomer", foreign_keys=[customer_id])

    def to_dict(self):
        return {
            "conversation_id": self.conversation_id,
            "workspace_id": self.workspace_id,
            "status": self.status,
            "priority": self.priority,
            "customer_id": self.customer_id,
            "customer_name": self.customer.full_name if self.customer else None,
            "assigned_to_user_id": self.assigned_to_user_id,
            "assigned_to_name": self.assignee.full_name if self.assignee else None,
            "assigned_to_email": self.assignee.email if self.assignee else None,
            "assigned_by_user_id": self.assigned_by_user_id,
            "assigned_by_name": self.assigned_by.full_name if self.assigned_by else None,
            "first_response_at": self.first_response_at.isoformat() if self.first_response_at else None,
            "resolved_at": self.resolved_at.isoformat() if self.resolved_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class WorkspaceInternalNote(db.Model):
    """Private team note attached to a business conversation. Never sent to external participants."""

    __tablename__ = "workspace_internal_notes"
    __table_args__ = (
        db.Index("ix_ws_internal_notes_ws_conv", "workspace_id", "conversation_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    author_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    content = db.Column(db.Text, nullable=False)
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

    workspace = db.relationship("Workspace")
    conversation = db.relationship("Conversation")
    author = db.relationship("User", foreign_keys=[author_id])

    def to_dict(self):
        return {
            "id": self.id,
            "workspace_id": self.workspace_id,
            "conversation_id": self.conversation_id,
            "author_id": self.author_id,
            "author_name": self.author.full_name if self.author else "Unknown",
            "author_email": self.author.email if self.author else None,
            "content": self.content,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class WorkspaceApproval(db.Model):
    """Approval request inside a business workspace with history tracking."""

    __tablename__ = "workspace_approvals"
    __table_args__ = (
        db.Index("ix_ws_approvals_ws_status", "workspace_id", "status"),
        db.Index("ix_ws_approvals_approver_status", "approver_id", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    conversation_id = db.Column(
        db.Integer,
        db.ForeignKey("conversations.id", ondelete="SET NULL"),
        nullable=True,
    )
    task_id = db.Column(
        db.Integer,
        db.ForeignKey("tasks.id", ondelete="SET NULL"),
        nullable=True,
    )
    title = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text, nullable=True)
    status = db.Column(
        db.String(20),
        nullable=False,
        default="pending",
        server_default="pending",
    )
    requested_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    approver_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    decision_comment = db.Column(db.Text, nullable=True)
    decided_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    decided_at = db.Column(db.DateTime(timezone=True), nullable=True)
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

    workspace = db.relationship("Workspace")
    conversation = db.relationship("Conversation")
    task = db.relationship("Task")
    requester = db.relationship("User", foreign_keys=[requested_by_id])
    approver = db.relationship("User", foreign_keys=[approver_id])
    decider = db.relationship("User", foreign_keys=[decided_by_id])
    history = db.relationship(
        "WorkspaceApprovalHistory",
        back_populates="approval",
        cascade="all, delete-orphan",
        order_by="WorkspaceApprovalHistory.created_at.asc(), WorkspaceApprovalHistory.id.asc()",
    )

    def to_dict(self, include_history=True):
        payload = {
            "id": self.id,
            "workspace_id": self.workspace_id,
            "conversation_id": self.conversation_id,
            "task_id": self.task_id,
            "title": self.title,
            "description": self.description,
            "status": self.status,
            "requested_by_id": self.requested_by_id,
            "requested_by_name": self.requester.full_name if self.requester else None,
            "approver_id": self.approver_id,
            "approver_name": self.approver.full_name if self.approver else None,
            "decision_comment": self.decision_comment,
            "decided_by_id": self.decided_by_id,
            "decided_by_name": self.decider.full_name if self.decider else None,
            "decided_at": self.decided_at.isoformat() if self.decided_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
        if include_history:
            payload["history"] = [entry.to_dict() for entry in self.history]
        return payload


class WorkspaceApprovalHistory(db.Model):
    """Immutable audit trail for approval creation, reassignment, and decisions."""

    __tablename__ = "workspace_approval_history"
    __table_args__ = (
        db.Index("ix_ws_approval_history_approval", "approval_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    approval_id = db.Column(
        db.Integer,
        db.ForeignKey("workspace_approvals.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    actor_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    action = db.Column(db.String(30), nullable=False)
    comment = db.Column(db.Text, nullable=True)
    created_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    approval = db.relationship("WorkspaceApproval", back_populates="history")
    actor = db.relationship("User", foreign_keys=[actor_id])

    def to_dict(self):
        return {
            "id": self.id,
            "approval_id": self.approval_id,
            "actor_id": self.actor_id,
            "actor_name": self.actor.full_name if self.actor else "System",
            "action": self.action,
            "comment": self.comment,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
