"""add one-time view attachment metadata

Revision ID: d91e7b2a4c60
Revises: c8d4a21f9b70
Create Date: 2026-12-24
"""
from alembic import op
import sqlalchemy as sa

revision = "d91e7b2a4c60"
down_revision = "c8d4a21f9b70"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("one_time_view", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(
            sa.Column("one_time_viewed_by", sa.Integer(), nullable=True)
        )
        batch_op.add_column(
            sa.Column("one_time_viewed_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.create_foreign_key(
            "fk_messages_one_time_viewed_by",
            "users",
            ["one_time_viewed_by"],
            ["id"],
            ondelete="SET NULL"
        )


def downgrade():
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.drop_constraint("fk_messages_one_time_viewed_by", type_="foreignkey")
        batch_op.drop_column("one_time_viewed_at")
        batch_op.drop_column("one_time_viewed_by")
        batch_op.drop_column("one_time_view")
