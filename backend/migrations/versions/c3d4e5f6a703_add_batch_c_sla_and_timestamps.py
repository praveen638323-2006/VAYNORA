"""Add Batch C SLA policy table and conversation SLA timestamps.

Revision ID: c3d4e5f6a703
Revises: b2c3d4e5f602
Create Date: 2026-12-26 20:58:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "c3d4e5f6a703"
down_revision = "b2c3d4e5f602"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "workspace_sla_policies",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("first_response_minutes", sa.Integer(), server_default="60", nullable=False),
        sa.Column("resolution_minutes", sa.Integer(), server_default="1440", nullable=False),
        sa.Column("business_hours_enabled", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("business_start_hour", sa.Integer(), server_default="9", nullable=False),
        sa.Column("business_end_hour", sa.Integer(), server_default="18", nullable=False),
        sa.Column("business_days", sa.String(length=32), server_default="0,1,2,3,4", nullable=False),
        sa.Column("holidays_csv", sa.Text(), server_default="", nullable=False),
        sa.Column("timezone", sa.String(length=64), server_default="UTC", nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("workspace_id", name="uq_ws_sla_policy_workspace"),
    )
    op.create_index("ix_ws_sla_policy_workspace", "workspace_sla_policies", ["workspace_id"])

    with op.batch_alter_table("workspace_conversation_states") as batch_op:
        batch_op.add_column(sa.Column("first_response_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True))


def downgrade():
    with op.batch_alter_table("workspace_conversation_states") as batch_op:
        batch_op.drop_column("resolved_at")
        batch_op.drop_column("first_response_at")

    op.drop_index("ix_ws_sla_policy_workspace", table_name="workspace_sla_policies")
    op.drop_table("workspace_sla_policies")
