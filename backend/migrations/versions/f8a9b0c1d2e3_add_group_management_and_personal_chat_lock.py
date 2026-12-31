"""add group management tables, conversation policies, and independent personal chat lock

Revision ID: f8a9b0c1d2e3
Revises: e5f6a7b8c905
Create Date: 2026-12-29 13:15:00.000000
"""
from alembic import op
import sqlalchemy as sa


revision = "f8a9b0c1d2e3"
down_revision = "e5f6a7b8c905"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.add_column(sa.Column("description", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("avatar_url", sa.String(length=500), nullable=True))
        batch_op.add_column(
            sa.Column("send_messages_policy", sa.String(length=20), nullable=False, server_default="all")
        )
        batch_op.add_column(
            sa.Column("edit_info_policy", sa.String(length=20), nullable=False, server_default="admins")
        )
        batch_op.add_column(
            sa.Column("invite_policy", sa.String(length=20), nullable=False, server_default="admins")
        )

    op.create_table(
        "group_invitations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("invited_user_id", sa.Integer(), nullable=False),
        sa.Column("invited_by_id", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["invited_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["invited_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_group_invitations_conv_status", "group_invitations", ["conversation_id", "status"])
    op.create_index("ix_group_invitations_invited_user", "group_invitations", ["invited_user_id", "status"])

    op.create_table(
        "group_audit_logs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("actor_id", sa.Integer(), nullable=True),
        sa.Column("target_user_id", sa.Integer(), nullable=True),
        sa.Column("action", sa.String(length=60), nullable=False),
        sa.Column("details", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["actor_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["target_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_group_audit_logs_conv_created", "group_audit_logs", ["conversation_id", "created_at"])

    op.create_table(
        "group_reports",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("reporter_id", sa.Integer(), nullable=True),
        sa.Column("reason", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["reporter_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_group_reports_conv", "group_reports", ["conversation_id"])

    op.create_table(
        "personal_chat_security",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("auto_lock_minutes", sa.Integer(), nullable=False, server_default="15"),
        sa.Column("failed_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("lockout_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", name="uq_personal_chat_security_user"),
    )
    op.create_index("ix_personal_chat_security_user_id", "personal_chat_security", ["user_id"])

    op.create_table(
        "personal_chat_sessions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_personal_chat_sessions_user", "personal_chat_sessions", ["user_id", "revoked"])
    op.create_index("ix_personal_chat_sessions_token_hash", "personal_chat_sessions", ["token_hash"], unique=True)


def downgrade():
    op.drop_index("ix_personal_chat_sessions_token_hash", table_name="personal_chat_sessions")
    op.drop_index("ix_personal_chat_sessions_user", table_name="personal_chat_sessions")
    op.drop_table("personal_chat_sessions")

    op.drop_index("ix_personal_chat_security_user_id", table_name="personal_chat_security")
    op.drop_table("personal_chat_security")

    op.drop_index("ix_group_reports_conv", table_name="group_reports")
    op.drop_table("group_reports")

    op.drop_index("ix_group_audit_logs_conv_created", table_name="group_audit_logs")
    op.drop_table("group_audit_logs")

    op.drop_index("ix_group_invitations_invited_user", table_name="group_invitations")
    op.drop_index("ix_group_invitations_conv_status", table_name="group_invitations")
    op.drop_table("group_invitations")

    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.drop_column("invite_policy")
        batch_op.drop_column("edit_info_policy")
        batch_op.drop_column("send_messages_policy")
        batch_op.drop_column("avatar_url")
        batch_op.drop_column("description")
