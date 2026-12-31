"""add private chat attachment metadata

Revision ID: c8d4a21f9b70
Revises: f3a7c91d6e20
Create Date: 2026-12-24
"""
from alembic import op
import sqlalchemy as sa

revision = "c8d4a21f9b70"
down_revision = "f3a7c91d6e20"
branch_labels = None
depends_on = None

def upgrade():
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.add_column(sa.Column("attachment_storage_name", sa.String(length=160), nullable=True))
        batch_op.add_column(sa.Column("attachment_original_name", sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column("attachment_mime_type", sa.String(length=127), nullable=True))
        batch_op.add_column(sa.Column("attachment_size", sa.BigInteger(), nullable=True))
        batch_op.create_unique_constraint("uq_messages_attachment_storage_name", ["attachment_storage_name"])

def downgrade():
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.drop_constraint("uq_messages_attachment_storage_name", type_="unique")
        batch_op.drop_column("attachment_size")
        batch_op.drop_column("attachment_mime_type")
        batch_op.drop_column("attachment_original_name")
        batch_op.drop_column("attachment_storage_name")
