"""add business accounts and workspaces

Revision ID: f2a8c4e9b601
Revises: e7b3c9d1a504
Create Date: 2026-12-15 22:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'f2a8c4e9b601'
down_revision = 'e7b3c9d1a504'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column('account_type', sa.String(length=20), server_default='personal', nullable=False)
        )
        batch_op.add_column(
            sa.Column('business_profile_enabled_at', sa.DateTime(timezone=True), nullable=True)
        )

    op.create_table(
        'workspaces',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('slug', sa.String(length=140), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('industry', sa.String(length=80), nullable=True),
        sa.Column('business_email', sa.String(length=120), nullable=True),
        sa.Column('website', sa.String(length=255), nullable=True),
        sa.Column('timezone', sa.String(length=64), server_default='UTC', nullable=False),
        sa.Column('default_member_role', sa.String(length=30), server_default='member', nullable=False),
        sa.Column('allow_member_channel_creation', sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column('require_approval_for_external', sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column('owner_id', sa.Integer(), nullable=False),
        sa.Column('is_active', sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['owner_id'], ['users.id'], name='fk_workspaces_owner_id'),
        sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('workspaces', schema=None) as batch_op:
        batch_op.create_index('ix_workspaces_owner_id', ['owner_id'], unique=False)
        batch_op.create_index('ix_workspaces_slug', ['slug'], unique=True)

    op.create_table(
        'workspace_members',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('workspace_id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('role', sa.String(length=30), server_default='member', nullable=False),
        sa.Column('status', sa.String(length=20), server_default='active', nullable=False),
        sa.Column('joined_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE', name='fk_workspace_members_user_id'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE', name='fk_workspace_members_workspace_id'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'user_id', name='uq_workspace_member')
    )
    with op.batch_alter_table('workspace_members', schema=None) as batch_op:
        batch_op.create_index('ix_workspace_members_user_ws', ['user_id', 'workspace_id'], unique=False)

    with op.batch_alter_table('conversations', schema=None) as batch_op:
        batch_op.add_column(sa.Column('workspace_id', sa.Integer(), nullable=True))
        batch_op.create_index('ix_conversations_workspace_id', ['workspace_id'], unique=False)
        batch_op.create_foreign_key(
            'fk_conversations_workspace_id',
            'workspaces',
            ['workspace_id'],
            ['id'],
            ondelete='CASCADE'
        )


def downgrade():
    with op.batch_alter_table('conversations', schema=None) as batch_op:
        batch_op.drop_constraint('fk_conversations_workspace_id', type_='foreignkey')
        batch_op.drop_index('ix_conversations_workspace_id')
        batch_op.drop_column('workspace_id')

    with op.batch_alter_table('workspace_members', schema=None) as batch_op:
        batch_op.drop_index('ix_workspace_members_user_ws')

    op.drop_table('workspace_members')

    with op.batch_alter_table('workspaces', schema=None) as batch_op:
        batch_op.drop_index('ix_workspaces_slug')
        batch_op.drop_index('ix_workspaces_owner_id')

    op.drop_table('workspaces')

    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.drop_column('business_profile_enabled_at')
        batch_op.drop_column('account_type')
