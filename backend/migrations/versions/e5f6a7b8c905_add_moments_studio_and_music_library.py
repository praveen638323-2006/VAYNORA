"""Add Creative Moments Studio design/music columns and Global Music Library tables.

Revision ID: e5f6a7b8c905
Revises: d4e5f6a7b804
Create Date: 2026-12-26 21:48:00.000000
"""
from alembic import op
import sqlalchemy as sa


revision = "e5f6a7b8c905"
down_revision = "d4e5f6a7b804"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("moments") as batch_op:
        batch_op.add_column(sa.Column("design_json", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("music_metadata_json", sa.Text(), nullable=True))

    op.create_table(
        "music_providers",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("slug", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("is_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("license_status", sa.String(length=40), server_default="preview_only", nullable=False),
        sa.Column("attribution_text", sa.String(length=200), nullable=True),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_index("ix_music_providers_slug", "music_providers", ["slug"])

    op.create_table(
        "music_track_metadata",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("provider_id", sa.Integer(), nullable=False),
        sa.Column("provider_track_id", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("artist", sa.String(length=200), nullable=False),
        sa.Column("album", sa.String(length=200), nullable=True),
        sa.Column("language", sa.String(length=40), nullable=False),
        sa.Column("genre", sa.String(length=60), nullable=True),
        sa.Column("category", sa.String(length=60), nullable=True),
        sa.Column("mood", sa.String(length=40), nullable=True),
        sa.Column("release_date", sa.String(length=32), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("artwork_url", sa.String(length=500), nullable=True),
        sa.Column("preview_url", sa.String(length=500), nullable=True),
        sa.Column("external_url", sa.String(length=500), nullable=True),
        sa.Column("region_code", sa.String(length=8), nullable=False),
        sa.Column("is_available", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("is_trending", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("is_new_release", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("attribution", sa.String(length=200), nullable=True),
        sa.Column("license_note", sa.String(length=200), nullable=True),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["provider_id"], ["music_providers.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("provider_id", "provider_track_id", name="uq_music_track_provider_tid"),
    )
    op.create_index("ix_music_track_metadata_provider_id", "music_track_metadata", ["provider_id"])
    op.create_index("ix_music_track_metadata_language", "music_track_metadata", ["language"])
    op.create_index("ix_music_track_metadata_genre", "music_track_metadata", ["genre"])
    op.create_index("ix_music_track_metadata_category", "music_track_metadata", ["category"])
    op.create_index("ix_music_track_metadata_region_code", "music_track_metadata", ["region_code"])
    op.create_index("ix_music_track_lang_trending", "music_track_metadata", ["language", "is_trending"])

    op.create_table(
        "music_sync_history",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("provider_id", sa.Integer(), nullable=True),
        sa.Column("sync_type", sa.String(length=40), nullable=False),
        sa.Column("region_code", sa.String(length=8), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("fetched_count", sa.Integer(), nullable=False),
        sa.Column("inserted_count", sa.Integer(), nullable=False),
        sa.Column("updated_count", sa.Integer(), nullable=False),
        sa.Column("error_message", sa.String(length=400), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["provider_id"], ["music_providers.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_music_sync_history_provider_id", "music_sync_history", ["provider_id"])

    op.create_table(
        "user_favorite_tracks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("track_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["track_id"], ["music_track_metadata.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "track_id", name="uq_user_favorite_track"),
    )
    op.create_index("ix_user_favorite_tracks_user_id", "user_favorite_tracks", ["user_id"])
    op.create_index("ix_user_favorite_tracks_track_id", "user_favorite_tracks", ["track_id"])


def downgrade():
    op.drop_index("ix_user_favorite_tracks_track_id", table_name="user_favorite_tracks")
    op.drop_index("ix_user_favorite_tracks_user_id", table_name="user_favorite_tracks")
    op.drop_table("user_favorite_tracks")

    op.drop_index("ix_music_sync_history_provider_id", table_name="music_sync_history")
    op.drop_table("music_sync_history")

    op.drop_index("ix_music_track_lang_trending", table_name="music_track_metadata")
    op.drop_index("ix_music_track_metadata_region_code", table_name="music_track_metadata")
    op.drop_index("ix_music_track_metadata_category", table_name="music_track_metadata")
    op.drop_index("ix_music_track_metadata_genre", table_name="music_track_metadata")
    op.drop_index("ix_music_track_metadata_language", table_name="music_track_metadata")
    op.drop_index("ix_music_track_metadata_provider_id", table_name="music_track_metadata")
    op.drop_table("music_track_metadata")

    op.drop_index("ix_music_providers_slug", table_name="music_providers")
    op.drop_table("music_providers")

    with op.batch_alter_table("moments") as batch_op:
        batch_op.drop_column("music_metadata_json")
        batch_op.drop_column("design_json")
