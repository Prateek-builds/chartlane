# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create per-viewer credential mappings for prompt data sources.

Revision ID: 0006
Revises: 0005
"""

from alembic import op
import sqlalchemy as sa


revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "viewer_credentials",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("datasource_key", sa.String(length=200), nullable=False),
        sa.Column("username", sa.String(length=200), nullable=False),
        sa.Column("secret_ref", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "datasource_key",
            "username",
            name="uq_viewer_credentials_datasource_username",
        ),
    )


def downgrade() -> None:
    op.drop_table("viewer_credentials")
