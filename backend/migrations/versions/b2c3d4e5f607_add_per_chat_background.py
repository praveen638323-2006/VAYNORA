"""Add per-user per-conversation chat background preference column.

Revision ID: b2c3d4e5f607
Revises: a1c2d3e4f506
Create Date: 2026-12-30
"""
from alembic import op
import sqlalchemy as sa


revision = "b2c3d4e5f607"
down_revision = "a1c2d3e4f506"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("conversation_members", schema=None) as batch_op:
        batch_op.add_column(sa.Column("chat_background_json", sa.Text(), nullable=True))


def downgrade():
    with op.batch_alter_table("conversation_members", schema=None) as batch_op:
        batch_op.drop_column("chat_background_json")
