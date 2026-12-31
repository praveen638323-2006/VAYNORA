"""Add Batch 3 Business Workspace operations tables.

Revision ID: c4d9e2f1a706
Revises: b2e4d8a1c605
Create Date: 2026-12-26 14:20:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "c4d9e2f1a706"
down_revision = "b2e4d8a1c605"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "workspace_conversation_states",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("assigned_to_user_id", sa.Integer(), nullable=True),
        sa.Column("assigned_by_user_id", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=20), server_default="open", nullable=False),
        sa.Column("priority", sa.String(length=20), server_default="medium", nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assigned_to_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["assigned_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("conversation_id", name="uq_ws_conv_state_conversation"),
    )
    op.create_index("ix_ws_conv_state_ws_status", "workspace_conversation_states", ["workspace_id", "status"])
    op.create_index("ix_ws_conv_state_ws_assignee", "workspace_conversation_states", ["workspace_id", "assigned_to_user_id"])

    op.create_table(
        "workspace_internal_notes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("author_id", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["author_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_ws_internal_notes_ws_conv",
        "workspace_internal_notes",
        ["workspace_id", "conversation_id", "created_at"],
    )

    op.create_table(
        "workspace_approvals",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=True),
        sa.Column("task_id", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=20), server_default="pending", nullable=False),
        sa.Column("requested_by_id", sa.Integer(), nullable=False),
        sa.Column("approver_id", sa.Integer(), nullable=True),
        sa.Column("decision_comment", sa.Text(), nullable=True),
        sa.Column("decided_by_id", sa.Integer(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["requested_by_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["approver_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["decided_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ws_approvals_ws_status", "workspace_approvals", ["workspace_id", "status"])
    op.create_index("ix_ws_approvals_approver_status", "workspace_approvals", ["approver_id", "status"])

    op.create_table(
        "workspace_approval_history",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("approval_id", sa.Integer(), nullable=False),
        sa.Column("actor_id", sa.Integer(), nullable=True),
        sa.Column("action", sa.String(length=30), nullable=False),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["approval_id"], ["workspace_approvals.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["actor_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_ws_approval_history_approval",
        "workspace_approval_history",
        ["approval_id", "created_at"],
    )


def downgrade():
    op.drop_index("ix_ws_approval_history_approval", table_name="workspace_approval_history")
    op.drop_table("workspace_approval_history")

    op.drop_index("ix_ws_approvals_approver_status", table_name="workspace_approvals")
    op.drop_index("ix_ws_approvals_ws_status", table_name="workspace_approvals")
    op.drop_table("workspace_approvals")

    op.drop_index("ix_ws_internal_notes_ws_conv", table_name="workspace_internal_notes")
    op.drop_table("workspace_internal_notes")

    op.drop_index("ix_ws_conv_state_ws_assignee", table_name="workspace_conversation_states")
    op.drop_index("ix_ws_conv_state_ws_status", table_name="workspace_conversation_states")
    op.drop_table("workspace_conversation_states")
