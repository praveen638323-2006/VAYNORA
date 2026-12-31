"""Add Batch A Customer CRM, custom tags, and agent availability status.

Revision ID: a1b2c3d4e501
Revises: f7a3b4c5d909
Create Date: 2026-12-26 20:50:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "a1b2c3d4e501"
down_revision = "f7a3b4c5d909"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "workspace_customers",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("full_name", sa.String(length=140), nullable=False),
        sa.Column("email", sa.String(length=140), nullable=True),
        sa.Column("phone", sa.String(length=40), nullable=True),
        sa.Column("company", sa.String(length=140), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=20), server_default="active", nullable=False),
        sa.Column("priority", sa.String(length=20), server_default="medium", nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ws_customers_ws_status", "workspace_customers", ["workspace_id", "status"])
    op.create_index("ix_ws_customers_ws_email", "workspace_customers", ["workspace_id", "email"])

    op.create_table(
        "workspace_tags",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("color", sa.String(length=24), server_default="#8b5cf6", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("workspace_id", "name", name="uq_ws_tag_workspace_name"),
    )
    op.create_index("ix_ws_tags_workspace", "workspace_tags", ["workspace_id"])

    op.create_table(
        "workspace_conversation_tags",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("conversation_id", sa.Integer(), nullable=False),
        sa.Column("tag_id", sa.Integer(), nullable=False),
        sa.Column("added_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tag_id"], ["workspace_tags.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["added_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("conversation_id", "tag_id", name="uq_ws_conv_tag"),
    )
    op.create_index("ix_ws_conv_tags_ws_tag", "workspace_conversation_tags", ["workspace_id", "tag_id"])

    with op.batch_alter_table("workspace_members") as batch_op:
        batch_op.add_column(
            sa.Column("availability_status", sa.String(length=20), server_default="online", nullable=False)
        )

    with op.batch_alter_table("workspace_conversation_states") as batch_op:
        batch_op.add_column(sa.Column("customer_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_ws_conv_state_customer",
            "workspace_customers",
            ["customer_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade():
    with op.batch_alter_table("workspace_conversation_states") as batch_op:
        batch_op.drop_constraint("fk_ws_conv_state_customer", type_="foreignkey")
        batch_op.drop_column("customer_id")

    with op.batch_alter_table("workspace_members") as batch_op:
        batch_op.drop_column("availability_status")

    op.drop_index("ix_ws_conv_tags_ws_tag", table_name="workspace_conversation_tags")
    op.drop_table("workspace_conversation_tags")

    op.drop_index("ix_ws_tags_workspace", table_name="workspace_tags")
    op.drop_table("workspace_tags")

    op.drop_index("ix_ws_customers_ws_email", table_name="workspace_customers")
    op.drop_index("ix_ws_customers_ws_status", table_name="workspace_customers")
    op.drop_table("workspace_customers")
