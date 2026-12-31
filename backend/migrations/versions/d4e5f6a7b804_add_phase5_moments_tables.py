"""Add Phase 5 Moments (Stories & Status) tables.

Revision ID: d4e5f6a7b804
Revises: c3d4e5f6a703
Create Date: 2026-12-26 21:26:00.000000
"""
from alembic import op
import sqlalchemy as sa


revision = "d4e5f6a7b804"
down_revision = "c3d4e5f6a703"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "moments",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("moment_type", sa.String(length=16), nullable=False),
        sa.Column("text_content", sa.String(length=700), nullable=True),
        sa.Column("caption", sa.String(length=300), nullable=True),
        sa.Column("bg_style", sa.String(length=120), nullable=True),
        sa.Column("text_color", sa.String(length=32), nullable=True),
        sa.Column("storage_name", sa.String(length=64), nullable=True),
        sa.Column("original_filename", sa.String(length=200), nullable=True),
        sa.Column("mime_type", sa.String(length=100), nullable=True),
        sa.Column("file_size", sa.Integer(), nullable=True),
        sa.Column("duration_seconds", sa.Float(), nullable=True),
        sa.Column("is_encrypted", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("privacy_mode", sa.String(length=16), server_default="contacts", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("storage_name"),
    )
    op.create_index("ix_moments_user_id", "moments", ["user_id"])
    op.create_index("ix_moments_expires_at", "moments", ["expires_at"])
    op.create_index("ix_moments_user_expires", "moments", ["user_id", "expires_at"])

    op.create_table(
        "moment_views",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("moment_id", sa.Integer(), nullable=False),
        sa.Column("viewer_id", sa.Integer(), nullable=False),
        sa.Column("viewed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["moment_id"], ["moments.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["viewer_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("moment_id", "viewer_id", name="uq_moment_views_moment_viewer"),
    )
    op.create_index("ix_moment_views_moment_id", "moment_views", ["moment_id"])
    op.create_index("ix_moment_views_viewer_id", "moment_views", ["viewer_id"])

    op.create_table(
        "moment_reactions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("moment_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("emoji", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["moment_id"], ["moments.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("moment_id", "user_id", name="uq_moment_reactions_moment_user"),
    )
    op.create_index("ix_moment_reactions_moment_id", "moment_reactions", ["moment_id"])
    op.create_index("ix_moment_reactions_user_id", "moment_reactions", ["user_id"])

    op.create_table(
        "moment_privacy",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("moment_id", sa.Integer(), nullable=False),
        sa.Column("target_user_id", sa.Integer(), nullable=False),
        sa.Column("rule", sa.String(length=16), nullable=False),
        sa.ForeignKeyConstraint(["moment_id"], ["moments.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["target_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("moment_id", "target_user_id", "rule", name="uq_moment_privacy_entry"),
    )
    op.create_index("ix_moment_privacy_moment_id", "moment_privacy", ["moment_id"])
    op.create_index("ix_moment_privacy_target_user_id", "moment_privacy", ["target_user_id"])


def downgrade():
    op.drop_index("ix_moment_privacy_target_user_id", table_name="moment_privacy")
    op.drop_index("ix_moment_privacy_moment_id", table_name="moment_privacy")
    op.drop_table("moment_privacy")

    op.drop_index("ix_moment_reactions_user_id", table_name="moment_reactions")
    op.drop_index("ix_moment_reactions_moment_id", table_name="moment_reactions")
    op.drop_table("moment_reactions")

    op.drop_index("ix_moment_views_viewer_id", table_name="moment_views")
    op.drop_index("ix_moment_views_moment_id", table_name="moment_views")
    op.drop_table("moment_views")

    op.drop_index("ix_moments_user_expires", table_name="moments")
    op.drop_index("ix_moments_expires_at", table_name="moments")
    op.drop_index("ix_moments_user_id", table_name="moments")
    op.drop_table("moments")
