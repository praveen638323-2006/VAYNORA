"""add batch 1 message hidden, message reminders, and shared tasks

Revision ID: e4b2c7d9a103
Revises: d91e7b2a4c60
Create Date: 2026-12-25
"""
from alembic import op
import sqlalchemy as sa

revision = "e4b2c7d9a103"
down_revision = "d91e7b2a4c60"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "message_hidden",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "message_id",
            sa.Integer(),
            sa.ForeignKey("messages.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("hidden_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("message_id", "user_id", name="uq_message_hidden_user"),
    )
    op.create_index("ix_message_hidden_message_id", "message_hidden", ["message_id"])
    op.create_index("ix_message_hidden_user_id", "message_hidden", ["user_id"])

    op.create_table(
        "message_reminders",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "conversation_id",
            sa.Integer(),
            sa.ForeignKey("conversations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "message_id",
            sa.Integer(),
            sa.ForeignKey("messages.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("remind_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "status",
            sa.String(length=20),
            nullable=False,
            server_default="pending",
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_message_reminders_conversation_id", "message_reminders", ["conversation_id"])
    op.create_index("ix_message_reminders_message_id", "message_reminders", ["message_id"])
    op.create_index(
        "ix_message_reminders_user_status_due",
        "message_reminders",
        ["user_id", "status", "remind_at"],
    )

    op.create_table(
        "tasks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "status",
            sa.String(length=20),
            nullable=False,
            server_default="todo",
        ),
        sa.Column(
            "priority",
            sa.String(length=20),
            nullable=False,
            server_default="medium",
        ),
        sa.Column(
            "source_type",
            sa.String(length=30),
            nullable=False,
            server_default="manual",
        ),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "assigned_to_user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "conversation_id",
            sa.Integer(),
            sa.ForeignKey("conversations.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "message_id",
            sa.Integer(),
            sa.ForeignKey("messages.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_tasks_creator_status", "tasks", ["created_by", "status"])
    op.create_index("ix_tasks_assignee_status", "tasks", ["assigned_to_user_id", "status"])
    op.create_index("ix_tasks_workspace_status", "tasks", ["workspace_id", "status"])


def downgrade():
    op.drop_index("ix_tasks_workspace_status", table_name="tasks")
    op.drop_index("ix_tasks_assignee_status", table_name="tasks")
    op.drop_index("ix_tasks_creator_status", table_name="tasks")
    op.drop_table("tasks")

    op.drop_index("ix_message_reminders_user_status_due", table_name="message_reminders")
    op.drop_index("ix_message_reminders_message_id", table_name="message_reminders")
    op.drop_index("ix_message_reminders_conversation_id", table_name="message_reminders")
    op.drop_table("message_reminders")

    op.drop_index("ix_message_hidden_user_id", table_name="message_hidden")
    op.drop_index("ix_message_hidden_message_id", table_name="message_hidden")
    op.drop_table("message_hidden")
