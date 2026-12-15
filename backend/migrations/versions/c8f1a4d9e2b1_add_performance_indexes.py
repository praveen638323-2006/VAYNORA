"""Add performance indexes for conversations, members, and messages

Revision ID: c8f1a4d9e2b1
Revises: b40eaf3c4192
Create Date: 2026-12-15 20:30:00.000000

"""
from alembic import op


# revision identifiers, used by Alembic.
revision = 'c8f1a4d9e2b1'
down_revision = 'b40eaf3c4192'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('conversations', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_conversations_created_at'), ['created_at'], unique=False)
        batch_op.create_index(batch_op.f('ix_conversations_created_by'), ['created_by'], unique=False)

    with op.batch_alter_table('conversation_members', schema=None) as batch_op:
        batch_op.create_index('ix_conversation_members_user_conv', ['user_id', 'conversation_id'], unique=False)

    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.create_index('ix_messages_conv_created_id', ['conversation_id', 'created_at', 'id'], unique=False)
        batch_op.create_index(batch_op.f('ix_messages_sender_id'), ['sender_id'], unique=False)


def downgrade():
    with op.batch_alter_table('messages', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_messages_sender_id'))
        batch_op.drop_index('ix_messages_conv_created_id')

    with op.batch_alter_table('conversation_members', schema=None) as batch_op:
        batch_op.drop_index('ix_conversation_members_user_conv')

    with op.batch_alter_table('conversations', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_conversations_created_by'))
        batch_op.drop_index(batch_op.f('ix_conversations_created_at'))
