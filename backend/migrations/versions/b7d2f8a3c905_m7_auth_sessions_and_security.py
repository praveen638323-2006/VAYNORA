"""m7 auth sessions, token blocklist, and invitation token hashes

Revision ID: b7d2f8a3c905
Revises: e1f9b3c4a702
Create Date: 2026-12-21 15:15:00.000000

"""
import hashlib

from alembic import op
import sqlalchemy as sa


revision = "b7d2f8a3c905"
down_revision = "e1f9b3c4a702"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "user_sessions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("session_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("refresh_jti_hash", sa.String(length=64), nullable=True),
        sa.Column("refresh_family_id", sa.String(length=64), nullable=False),
        sa.Column("device_label", sa.String(length=160), nullable=True),
        sa.Column("ip_address", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_reason", sa.String(length=64), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_user_sessions_session_id", "user_sessions", ["session_id"], unique=True)
    op.create_index("ix_user_sessions_user_id", "user_sessions", ["user_id"], unique=False)
    op.create_index("ix_user_sessions_refresh_jti_hash", "user_sessions", ["refresh_jti_hash"], unique=False)
    op.create_index("ix_user_sessions_refresh_family_id", "user_sessions", ["refresh_family_id"], unique=False)
    op.create_index("ix_user_sessions_user_revoked", "user_sessions", ["user_id", "revoked_at"], unique=False)

    op.create_table(
        "revoked_tokens",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("jti_hash", sa.String(length=64), nullable=False),
        sa.Column("token_type", sa.String(length=16), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column("session_id", sa.String(length=64), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_revoked_tokens_jti_hash", "revoked_tokens", ["jti_hash"], unique=True)
    op.create_index("ix_revoked_tokens_user_id", "revoked_tokens", ["user_id"], unique=False)
    op.create_index("ix_revoked_tokens_session_id", "revoked_tokens", ["session_id"], unique=False)

    op.add_column(
        "workspace_invitations",
        sa.Column("token_hash", sa.String(length=64), nullable=True),
    )
    op.create_index(
        "ix_workspace_invitations_token_hash",
        "workspace_invitations",
        ["token_hash"],
        unique=True,
    )

    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, token, token_hash FROM workspace_invitations")).fetchall()
    for row in rows:
        inv_id = row[0]
        raw_token = row[1]
        existing_hash = row[2]
        if raw_token and not existing_hash:
            digest = hashlib.sha256(str(raw_token).encode("utf-8")).hexdigest()
            bind.execute(
                sa.text(
                    "UPDATE workspace_invitations SET token = :digest, token_hash = :digest WHERE id = :inv_id"
                ),
                {"digest": digest, "inv_id": inv_id},
            )


def downgrade():
    op.drop_index("ix_workspace_invitations_token_hash", table_name="workspace_invitations")
    op.drop_column("workspace_invitations", "token_hash")

    op.drop_index("ix_revoked_tokens_session_id", table_name="revoked_tokens")
    op.drop_index("ix_revoked_tokens_user_id", table_name="revoked_tokens")
    op.drop_index("ix_revoked_tokens_jti_hash", table_name="revoked_tokens")
    op.drop_table("revoked_tokens")

    op.drop_index("ix_user_sessions_user_revoked", table_name="user_sessions")
    op.drop_index("ix_user_sessions_refresh_family_id", table_name="user_sessions")
    op.drop_index("ix_user_sessions_refresh_jti_hash", table_name="user_sessions")
    op.drop_index("ix_user_sessions_user_id", table_name="user_sessions")
    op.drop_index("ix_user_sessions_session_id", table_name="user_sessions")
    op.drop_table("user_sessions")
