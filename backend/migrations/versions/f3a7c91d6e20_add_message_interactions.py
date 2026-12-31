
"""add message interactions

Revision ID: f3a7c91d6e20
Revises: be260d1d2736
Create Date: 2026-12-24
"""

from alembic import op
import sqlalchemy as sa


revision = "f3a7c91d6e20"
down_revision = "be260d1d2736"
branch_labels = None
depends_on = None


def upgrade():
    # Message reply, forward and pin fields
    op.add_column(
        "messages",
        sa.Column("reply_to_message_id", sa.Integer(), nullable=True)
    )

    op.add_column(
        "messages",
        sa.Column("forwarded_from_message_id", sa.Integer(), nullable=True)
    )

    op.add_column(
        "messages",
        sa.Column(
            "is_pinned",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false()
        )
    )

    op.add_column(
        "messages",
        sa.Column("pinned_by", sa.Integer(), nullable=True)
    )

    op.add_column(
        "messages",
        sa.Column("pinned_at", sa.DateTime(timezone=True), nullable=True)
    )

    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.create_foreign_key(
            "fk_messages_reply_to_message",
            "messages",
            ["reply_to_message_id"],
            ["id"],
            ondelete="SET NULL"
        )

        batch_op.create_foreign_key(
            "fk_messages_forwarded_from_message",
            "messages",
            ["forwarded_from_message_id"],
            ["id"],
            ondelete="SET NULL"
        )

        batch_op.create_foreign_key(
            "fk_messages_pinned_by_user",
            "users",
            ["pinned_by"],
            ["id"],
            ondelete="SET NULL"
        )

    op.create_index(
        "ix_messages_reply_to",
        "messages",
        ["reply_to_message_id"]
    )

    op.create_index(
        "ix_messages_forwarded_from",
        "messages",
        ["forwarded_from_message_id"]
    )

    op.create_index(
        "ix_messages_is_pinned",
        "messages",
        ["conversation_id", "is_pinned"]
    )

    # Message reactions table
    op.create_table(
        "message_reactions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("message_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("emoji", sa.String(length=32), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            ["messages.id"],
            name="fk_message_reactions_message",
            ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_message_reactions_user",
            ondelete="CASCADE"
        ),
        sa.UniqueConstraint(
            "message_id",
            "user_id",
            "emoji",
            name="uq_message_reaction_user_emoji"
        )
    )

    op.create_index(
        "ix_message_reactions_message",
        "message_reactions",
        ["message_id"]
    )

    # Saved messages table
    op.create_table(
        "saved_messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("message_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column(
            "saved_at",
            sa.DateTime(timezone=True),
            nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            ["messages.id"],
            name="fk_saved_messages_message",
            ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_saved_messages_user",
            ondelete="CASCADE"
        ),
        sa.UniqueConstraint(
            "message_id",
            "user_id",
            name="uq_saved_message_user"
        )
    )

    op.create_index(
        "ix_saved_messages_user",
        "saved_messages",
        ["user_id"]
    )


def downgrade():
    op.drop_index("ix_saved_messages_user", table_name="saved_messages")
    op.drop_table("saved_messages")

    op.drop_index(
        "ix_message_reactions_message",
        table_name="message_reactions"
    )
    op.drop_table("message_reactions")

    op.drop_index("ix_messages_is_pinned", table_name="messages")
    op.drop_index("ix_messages_forwarded_from", table_name="messages")
    op.drop_index("ix_messages_reply_to", table_name="messages")

    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.drop_constraint(
            "fk_messages_pinned_by_user",
            type_="foreignkey"
        )

        batch_op.drop_constraint(
            "fk_messages_forwarded_from_message",
            type_="foreignkey"
        )

        batch_op.drop_constraint(
            "fk_messages_reply_to_message",
            type_="foreignkey"
        )

        batch_op.drop_column("pinned_at")
        batch_op.drop_column("pinned_by")
        batch_op.drop_column("is_pinned")
        batch_op.drop_column("forwarded_from_message_id")
        batch_op.drop_column("reply_to_message_id")
