"""Add Batch B workspace response templates table.

Revision ID: b2c3d4e5f602
Revises: a1b2c3d4e501
Create Date: 2026-12-26 20:54:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "b2c3d4e5f602"
down_revision = "a1b2c3d4e501"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "workspace_response_templates",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=60), server_default="General", nullable=False),
        sa.Column("shortcut", sa.String(length=40), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ws_templates_ws_category", "workspace_response_templates", ["workspace_id", "category"])


def downgrade():
    op.drop_index("ix_ws_templates_ws_category", table_name="workspace_response_templates")
    op.drop_table("workspace_response_templates")
