# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Add workbook_views.tags (tags on views).

Revision ID: 0014
Revises: 0013
"""

from alembic import op
import sqlalchemy as sa


revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("workbook_views") as batch:
        batch.add_column(
            sa.Column(
                "tags",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'[]'"),
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("workbook_views") as batch:
        batch.drop_column("tags")
