"""Add Phase 2 Block & Archive schema.

Revision ID: d5e8f1a2b907
Revises: c4d9e2f1a706
Create Date: 2026-12-26 14:48:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "d5e8f1a2b907"
down_revision = "c4d9e2f1a706"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "blocked_users",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("blocker_id", sa.Integer(), nullable=False),
        sa.Column("blocked_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["blocker_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["blocked_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("blocker_id", "blocked_id", name="uq_blocked_user_pair"),
        sa.CheckConstraint("blocker_id != blocked_id", name="ck_blocked_user_not_self"),
    )
    op.create_index("ix_blocked_users_blocker", "blocked_users", ["blocker_id"])
    op.create_index("ix_blocked_users_blocked", "blocked_users", ["blocked_id"])

    with op.batch_alter_table("conversation_members") as batch_op:
        batch_op.add_column(
            sa.Column("is_archived", sa.Boolean(), server_default=sa.false(), nullable=False)
        )
        batch_op.add_column(
            sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True)
        )


def downgrade():
    with op.batch_alter_table("conversation_members") as batch_op:
        batch_op.drop_column("archived_at")
        batch_op.drop_column("is_archived")

    op.drop_index("ix_blocked_users_blocked", table_name="blocked_users")
    op.drop_index("ix_blocked_users_blocker", table_name="blocked_users")
    op.drop_table("blocked_users")
