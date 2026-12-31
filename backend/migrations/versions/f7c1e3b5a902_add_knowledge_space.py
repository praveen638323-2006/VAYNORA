"""add knowledge space collections, tags, and items

Revision ID: f7c1e3b5a902
Revises: e4b2c7d9a103
Create Date: 2026-12-25
"""
from alembic import op
import sqlalchemy as sa

revision = "f7c1e3b5a902"
down_revision = "e4b2c7d9a103"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "knowledge_collections",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("description", sa.String(length=400), nullable=True),
        sa.Column("color", sa.String(length=20), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "name", name="uq_knowledge_collections_user_name"),
    )
    op.create_index("ix_knowledge_collections_user_id", "knowledge_collections", ["user_id"])

    op.create_table(
        "knowledge_tags",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=50), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "name", name="uq_knowledge_tags_user_name"),
    )
    op.create_index("ix_knowledge_tags_user_id", "knowledge_tags", ["user_id"])

    op.create_table(
        "knowledge_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("item_type", sa.String(length=20), nullable=False, server_default="note"),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("content", sa.Text(), nullable=True),
        sa.Column(
            "collection_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_collections.id", ondelete="SET NULL"),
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
        sa.Column(
            "converted_task_id",
            sa.Integer(),
            sa.ForeignKey("tasks.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_knowledge_items_user_type", "knowledge_items", ["user_id", "item_type"])
    op.create_index(
        "ix_knowledge_items_user_collection",
        "knowledge_items",
        ["user_id", "collection_id"],
    )

    op.create_table(
        "knowledge_item_tags",
        sa.Column(
            "item_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_items.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "tag_id",
            sa.Integer(),
            sa.ForeignKey("knowledge_tags.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )


def downgrade():
    op.drop_table("knowledge_item_tags")
    op.drop_index("ix_knowledge_items_user_collection", table_name="knowledge_items")
    op.drop_index("ix_knowledge_items_user_type", table_name="knowledge_items")
    op.drop_table("knowledge_items")
    op.drop_index("ix_knowledge_tags_user_id", table_name="knowledge_tags")
    op.drop_table("knowledge_tags")
    op.drop_index("ix_knowledge_collections_user_id", table_name="knowledge_collections")
    op.drop_table("knowledge_collections")
