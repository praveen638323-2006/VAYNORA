"""Add Smart Archive Vault categories, metadata, and history tables.

Revision ID: e6f2a3b4c808
Revises: d5e8f1a2b907
Create Date: 2026-12-26 15:02:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "e6f2a3b4c808"
down_revision = "d5e8f1a2b907"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "archive_categories",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("color", sa.String(length=24), server_default="#8b5cf6", nullable=False),
        sa.Column("is_default", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "name", name="uq_archive_category_user_name"),
    )
    op.create_index("ix_archive_categories_user", "archive_categories", ["user_id"])

    op.create_table(
        "archive_conversation_meta",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("category_id", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["category_id"], ["archive_categories.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "conversation_id", name="uq_archive_meta_user_conv"),
    )
    op.create_index("ix_archive_meta_user_cat", "archive_conversation_meta", ["user_id", "category_id"])

    op.create_table(
        "archive_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=True),
        sa.Column("actor_id", sa.Integer(), nullable=True),
        sa.Column("action", sa.String(length=40), nullable=False),
        sa.Column("details", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["actor_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_archive_events_user_created", "archive_events", ["user_id", "created_at"])


def downgrade():
    op.drop_index("ix_archive_events_user_created", table_name="archive_events")
    op.drop_table("archive_events")

    op.drop_index("ix_archive_meta_user_cat", table_name="archive_conversation_meta")
    op.drop_table("archive_conversation_meta")

    op.drop_index("ix_archive_categories_user", table_name="archive_categories")
    op.drop_table("archive_categories")
