"""add message encryption columns

Revision ID: c4e8a2f1d903
Revises: a9c4d7e2b810
Create Date: 2026-12-15 22:45:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'c4e8a2f1d903'
down_revision = 'a9c4d7e2b810'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.add_column(sa.Column('content_ciphertext', sa.Text(), nullable=True))
        batch_op.add_column(sa.Column('content_nonce', sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column('encryption_key_version', sa.String(length=32), nullable=True))
        batch_op.add_column(
            sa.Column('encryption_status', sa.String(length=20), server_default='plaintext', nullable=False)
        )
        batch_op.create_index('ix_messages_encryption_key_version', ['encryption_key_version'], unique=False)
        batch_op.create_index('ix_messages_encryption_status_id', ['encryption_status', 'id'], unique=False)


def downgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.drop_index('ix_messages_encryption_status_id')
        batch_op.drop_index('ix_messages_encryption_key_version')
        batch_op.drop_column('encryption_status')
        batch_op.drop_column('encryption_key_version')
        batch_op.drop_column('content_nonce')
        batch_op.drop_column('content_ciphertext')
