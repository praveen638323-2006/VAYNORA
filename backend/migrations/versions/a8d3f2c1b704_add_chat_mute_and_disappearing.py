"""add per-user mute and disappearing messages TTL/expiry

Revision ID: a8d3f2c1b704
Revises: f7c1e3b5a902
Create Date: 2026-12-26
"""
from alembic import op
import sqlalchemy as sa

revision = "a8d3f2c1b704"
down_revision = "f7c1e3b5a902"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.add_column(sa.Column("disappearing_seconds", sa.Integer(), nullable=True))

    with op.batch_alter_table("conversation_members", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("is_muted", sa.Boolean(), nullable=False, server_default=sa.false())
        )

    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.add_column(sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.create_index("ix_messages_expires_at", ["expires_at"])


def downgrade():
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.drop_index("ix_messages_expires_at")
        batch_op.drop_column("expires_at")

    with op.batch_alter_table("conversation_members", schema=None) as batch_op:
        batch_op.drop_column("is_muted")

    with op.batch_alter_table("conversations", schema=None) as batch_op:
        batch_op.drop_column("disappearing_seconds")
