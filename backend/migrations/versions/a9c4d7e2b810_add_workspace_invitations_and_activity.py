"""add workspace invitations and activity

Revision ID: a9c4d7e2b810
Revises: f2a8c4e9b601
Create Date: 2026-12-15 22:15:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'a9c4d7e2b810'
down_revision = 'f2a8c4e9b601'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'workspace_invitations',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('workspace_id', sa.Integer(), nullable=False),
        sa.Column('email', sa.String(length=120), nullable=False),
        sa.Column('invited_user_id', sa.Integer(), nullable=True),
        sa.Column('invited_by', sa.Integer(), nullable=True),
        sa.Column('role', sa.String(length=30), server_default='member', nullable=False),
        sa.Column('token', sa.String(length=64), nullable=False),
        sa.Column('status', sa.String(length=20), server_default='pending', nullable=False),
        sa.Column('message', sa.String(length=300), nullable=True),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('responded_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['invited_by'], ['users.id'], ondelete='SET NULL', name='fk_ws_invitations_invited_by'),
        sa.ForeignKeyConstraint(['invited_user_id'], ['users.id'], ondelete='SET NULL', name='fk_ws_invitations_invited_user'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE', name='fk_ws_invitations_workspace'),
        sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('workspace_invitations', schema=None) as batch_op:
        batch_op.create_index('ix_workspace_invitations_email', ['email'], unique=False)
        batch_op.create_index('ix_workspace_invitations_email_status', ['email', 'status'], unique=False)
        batch_op.create_index('ix_workspace_invitations_invited_user_id', ['invited_user_id'], unique=False)
        batch_op.create_index('ix_workspace_invitations_token', ['token'], unique=True)
        batch_op.create_index('ix_workspace_invitations_workspace_id', ['workspace_id'], unique=False)
        batch_op.create_index('ix_workspace_invitations_ws_status', ['workspace_id', 'status'], unique=False)

    op.create_table(
        'workspace_activities',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('workspace_id', sa.Integer(), nullable=False),
        sa.Column('actor_id', sa.Integer(), nullable=True),
        sa.Column('target_user_id', sa.Integer(), nullable=True),
        sa.Column('action', sa.String(length=60), nullable=False),
        sa.Column('details', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['actor_id'], ['users.id'], ondelete='SET NULL', name='fk_ws_activities_actor'),
        sa.ForeignKeyConstraint(['target_user_id'], ['users.id'], ondelete='SET NULL', name='fk_ws_activities_target_user'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE', name='fk_ws_activities_workspace'),
        sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('workspace_activities', schema=None) as batch_op:
        batch_op.create_index('ix_workspace_activities_action', ['action'], unique=False)
        batch_op.create_index('ix_workspace_activities_actor_id', ['actor_id'], unique=False)
        batch_op.create_index('ix_workspace_activities_created_at', ['created_at'], unique=False)
        batch_op.create_index('ix_workspace_activities_workspace_id', ['workspace_id'], unique=False)
        batch_op.create_index('ix_workspace_activities_ws_created', ['workspace_id', 'created_at'], unique=False)


def downgrade():
    with op.batch_alter_table('workspace_activities', schema=None) as batch_op:
        batch_op.drop_index('ix_workspace_activities_ws_created')
        batch_op.drop_index('ix_workspace_activities_workspace_id')
        batch_op.drop_index('ix_workspace_activities_created_at')
        batch_op.drop_index('ix_workspace_activities_actor_id')
        batch_op.drop_index('ix_workspace_activities_action')

    op.drop_table('workspace_activities')

    with op.batch_alter_table('workspace_invitations', schema=None) as batch_op:
        batch_op.drop_index('ix_workspace_invitations_ws_status')
        batch_op.drop_index('ix_workspace_invitations_workspace_id')
        batch_op.drop_index('ix_workspace_invitations_token')
        batch_op.drop_index('ix_workspace_invitations_invited_user_id')
        batch_op.drop_index('ix_workspace_invitations_email_status')
        batch_op.drop_index('ix_workspace_invitations_email')

    op.drop_table('workspace_invitations')
