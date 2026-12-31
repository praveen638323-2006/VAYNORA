"""add user bio column

Revision ID: b2e4d8a1c605
Revises: a8d3f2c1b704
Create Date: 2026-12-26
"""
from alembic import op
import sqlalchemy as sa

revision = "b2e4d8a1c605"
down_revision = "a8d3f2c1b704"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("bio", sa.String(length=280), nullable=True))


def downgrade():
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("bio")
