# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Add custom_views.is_default ("Make it my default").

Revision ID: 0013
Revises: 0012
"""

from alembic import op
import sqlalchemy as sa


revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("custom_views") as batch:
        batch.add_column(
            sa.Column(
                "is_default",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("custom_views") as batch:
        batch.drop_column("is_default")
