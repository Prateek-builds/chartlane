# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create persistent connector data source definitions.

Revision ID: 0010
Revises: 0009
"""

from alembic import op
import sqlalchemy as sa


revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "connect_definitions",
        sa.Column("id", sa.String(length=200), nullable=False),
        sa.Column(
            "site_id",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
        sa.Column(
            "owner_id",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("connect_definitions")
