"""Add Game Zone match history, participants, and achievements tables.

Revision ID: c3d4e5f6a708
Revises: b2c3d4e5f607
Create Date: 2026-12-30
"""
from alembic import op
import sqlalchemy as sa


revision = "c3d4e5f6a708"
down_revision = "b2c3d4e5f607"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "game_matches",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("game_id", sa.String(length=32), nullable=False),
        sa.Column("game_type", sa.String(length=40), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("winner_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("is_draw", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("moves_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("duration_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("metadata_json", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_game_matches_game_id", "game_matches", ["game_id"])
    op.create_index("ix_game_matches_game_type", "game_matches", ["game_type"])
    op.create_index("ix_game_matches_winner_user_id", "game_matches", ["winner_user_id"])
    op.create_index("ix_game_matches_created_at", "game_matches", ["created_at"])

    op.create_table(
        "game_match_participants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("match_id", sa.Integer(), sa.ForeignKey("game_matches.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("result", sa.String(length=16), nullable=False),
        sa.Column("score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("match_id", "user_id", name="uq_game_match_participant"),
    )
    op.create_index("ix_game_match_participants_user", "game_match_participants", ["user_id", "created_at"])

    op.create_table(
        "game_achievements",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("achievement_key", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("description", sa.String(length=200), nullable=False),
        sa.Column("game_type", sa.String(length=40), nullable=True),
        sa.Column("unlocked_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "achievement_key", name="uq_user_game_achievement"),
    )
    op.create_index("ix_game_achievements_user_id", "game_achievements", ["user_id"])


def downgrade():
    op.drop_index("ix_game_achievements_user_id", table_name="game_achievements")
    op.drop_table("game_achievements")
    op.drop_index("ix_game_match_participants_user", table_name="game_match_participants")
    op.drop_table("game_match_participants")
    op.drop_index("ix_game_matches_created_at", table_name="game_matches")
    op.drop_index("ix_game_matches_winner_user_id", table_name="game_matches")
    op.drop_index("ix_game_matches_game_type", table_name="game_matches")
    op.drop_index("ix_game_matches_game_id", table_name="game_matches")
    op.drop_table("game_matches")
