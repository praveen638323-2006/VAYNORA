"""add unified lock vault columns (global_lock_enabled, conversation_members.is_locked)

Revision ID: a1c2d3e4f506
Revises: f8a9b0c1d2e3
Create Date: 2026-12-29 14:00:00.000000
"""
from alembic import op
import sqlalchemy as sa


revision = "a1c2d3e4f506"
down_revision = "f8a9b0c1d2e3"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("conversation_members", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("is_locked", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(
            sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True)
        )

    with op.batch_alter_table("personal_chat_security", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("global_lock_enabled", sa.Boolean(), nullable=False, server_default=sa.false())
        )


def downgrade():
    with op.batch_alter_table("personal_chat_security", schema=None) as batch_op:
        batch_op.drop_column("global_lock_enabled")

    with op.batch_alter_table("conversation_members", schema=None) as batch_op:
        batch_op.drop_column("locked_at")
        batch_op.drop_column("is_locked")
