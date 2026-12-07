# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Add missing site memberships for server administrators.

Revision ID: 0008
Revises: 0007
"""

from alembic import op
import sqlalchemy as sa


revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()

    sites = sa.table("sites", sa.column("id", sa.Integer))
    users = sa.table(
        "users",
        sa.column("id", sa.Integer),
        sa.column("server_admin", sa.Boolean),
    )
    site_users = sa.table(
        "site_users",
        sa.column("site_id", sa.Integer),
        sa.column("user_id", sa.Integer),
        sa.column("site_role", sa.String),
        sa.column("created_at", sa.DateTime),
    )

    existing_membership = (
        sa.select(sa.literal(1))
        .select_from(site_users)
        .where(
            sa.and_(
                site_users.c.site_id == sites.c.id,
                site_users.c.user_id == users.c.id,
            )
        )
        .correlate(sites, users)
        .exists()
    )

    missing_memberships = (
        sa.select(
            sites.c.id,
            users.c.id,
            sa.literal("ServerAdministrator"),
            sa.func.now(),
        )
        .select_from(sites)
        .select_from(users)
        .where(users.c.server_admin == sa.true())
        .where(~existing_membership)
    )

    bind.execute(
        site_users.insert().from_select(
            ["site_id", "user_id", "site_role", "created_at"],
            missing_memberships,
        )
    )


def downgrade() -> None:
    # Membership rows are user data and are intentionally retained.
    pass
