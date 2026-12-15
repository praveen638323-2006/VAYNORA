"""Add client_message_id idempotency column to messages

Revision ID: d4a9e2b7c103
Revises: c8f1a4d9e2b1
Create Date: 2026-12-15 21:26:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'd4a9e2b7c103'
down_revision = 'c8f1a4d9e2b1'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.add_column(sa.Column('client_message_id', sa.String(length=64), nullable=True))
        batch_op.create_unique_constraint(
            'uq_messages_client_id',
            ['conversation_id', 'sender_id', 'client_message_id'],
        )


def downgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.drop_constraint('uq_messages_client_id', type_='unique')
        batch_op.drop_column('client_message_id')
