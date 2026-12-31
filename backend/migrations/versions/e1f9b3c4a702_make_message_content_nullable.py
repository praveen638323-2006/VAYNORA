"""make message content nullable for m4 encrypted writes

Revision ID: e1f9b3c4a702
Revises: c4e8a2f1d903
Create Date: 2026-12-15 23:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'e1f9b3c4a702'
down_revision = 'c4e8a2f1d903'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.alter_column(
            'content',
            existing_type=sa.Text(),
            nullable=True,
        )


def downgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.alter_column(
            'content',
            existing_type=sa.Text(),
            nullable=False,
        )
