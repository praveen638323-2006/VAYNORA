"""Add Secure Archive Vault PIN security and session tables.

Revision ID: f7a3b4c5d909
Revises: e6f2a3b4c808
Create Date: 2026-12-26 20:05:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "f7a3b4c5d909"
down_revision = "e6f2a3b4c808"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "archive_vault_security",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("pin_hash", sa.String(length=255), nullable=False),
        sa.Column("pin_length", sa.Integer(), server_default="4", nullable=False),
        sa.Column("auto_lock_minutes", sa.Integer(), server_default="5", nullable=False),
        sa.Column("failed_attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("lockout_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", name="uq_archive_vault_security_user"),
        sa.CheckConstraint("pin_length IN (4, 6)", name="ck_vault_pin_length"),
    )
    op.create_index("ix_archive_vault_security_user", "archive_vault_security", ["user_id"])

    op.create_table(
        "archive_vault_sessions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index("ix_archive_vault_sessions_token_hash", "archive_vault_sessions", ["token_hash"])
    op.create_index("ix_archive_vault_sessions_user", "archive_vault_sessions", ["user_id", "revoked"])


def downgrade():
    op.drop_index("ix_archive_vault_sessions_user", table_name="archive_vault_sessions")
    op.drop_index("ix_archive_vault_sessions_token_hash", table_name="archive_vault_sessions")
    op.drop_table("archive_vault_sessions")

    op.drop_index("ix_archive_vault_security_user", table_name="archive_vault_security")
    op.drop_table("archive_vault_security")
