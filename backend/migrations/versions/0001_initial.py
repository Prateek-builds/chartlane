# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create the initial ChartLane server schema.

Revision ID: 0001
Revises:
"""
from alembic import op
import sqlalchemy as sa


revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "sites",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("content_url", sa.String(length=255), nullable=False),
        sa.Column("state", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("settings", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("content_url", name="uq_sites_content_url"),
    )

    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("username", sa.String(length=255), nullable=False),
        sa.Column("domain", sa.String(length=255), nullable=False),
        sa.Column("display_name", sa.String(length=255), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=True),
        sa.Column("auth_source", sa.String(length=32), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=True),
        sa.Column("server_admin", sa.Boolean(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("failed_logins", sa.Integer(), nullable=False),
        sa.Column("locked_until", sa.DateTime(), nullable=True),
        sa.Column("last_login", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "username", "domain", name="uq_users_username_domain"
        ),
    )

    op.create_table(
        "site_users",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("site_role", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("last_login", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "site_id", "user_id", name="uq_site_users_site_user"
        ),
    )
    op.create_index(
        "ix_site_users_site_id", "site_users", ["site_id"], unique=False
    )
    op.create_index(
        "ix_site_users_user_id", "site_users", ["user_id"], unique=False
    )

    op.create_table(
        "groups",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("domain", sa.String(length=255), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("minimum_site_role", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "site_id", "name", "domain", name="uq_groups_site_name_domain"
        ),
    )
    op.create_index("ix_groups_site_id", "groups", ["site_id"], unique=False)

    op.create_table(
        "group_users",
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["group_id"], ["groups.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("group_id", "user_id"),
    )
    op.create_index(
        "ix_group_users_group_id", "group_users", ["group_id"], unique=False
    )
    op.create_index(
        "ix_group_users_user_id", "group_users", ["user_id"], unique=False
    )

    op.create_table(
        "projects",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("parent_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("content_permissions", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.ForeignKeyConstraint(
            ["parent_id"], ["projects.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_projects_site_id", "projects", ["site_id"], unique=False
    )
    op.create_index(
        "ix_projects_parent_id", "projects", ["parent_id"], unique=False
    )
    op.create_index(
        "ix_projects_owner_id", "projects", ["owner_id"], unique=False
    )

    op.create_table(
        "permission_rules",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("scope", sa.String(length=32), nullable=False),
        sa.Column("target_id", sa.Integer(), nullable=False),
        sa.Column("grantee_type", sa.String(length=16), nullable=False),
        sa.Column("grantee_id", sa.Integer(), nullable=False),
        sa.Column("capability", sa.String(length=64), nullable=False),
        sa.Column("mode", sa.String(length=16), nullable=False),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "scope",
            "target_id",
            "grantee_type",
            "grantee_id",
            "capability",
            name="uq_permission_rules_target_grantee_capability",
        ),
    )
    op.create_index(
        "ix_permission_rules_site_id",
        "permission_rules",
        ["site_id"],
        unique=False,
    )

    op.create_table(
        "workbooks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("current_revision", sa.Integer(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("show_tabs", sa.Boolean(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "site_id",
            "project_id",
            "name",
            name="uq_workbooks_site_project_name",
        ),
    )
    op.create_index(
        "ix_workbooks_site_id", "workbooks", ["site_id"], unique=False
    )
    op.create_index(
        "ix_workbooks_project_id", "workbooks", ["project_id"], unique=False
    )
    op.create_index(
        "ix_workbooks_owner_id", "workbooks", ["owner_id"], unique=False
    )

    op.create_table(
        "workbook_revisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workbook_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("publisher_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(["publisher_id"], ["users.id"]),
        sa.ForeignKeyConstraint(
            ["workbook_id"], ["workbooks.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workbook_id",
            "number",
            name="uq_workbook_revisions_workbook_number",
        ),
    )
    op.create_index(
        "ix_workbook_revisions_workbook_id",
        "workbook_revisions",
        ["workbook_id"],
        unique=False,
    )
    op.create_index(
        "ix_workbook_revisions_publisher_id",
        "workbook_revisions",
        ["publisher_id"],
        unique=False,
    )

    op.create_table(
        "workbook_views",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workbook_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workbook_id"], ["workbooks.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workbook_views_workbook_id",
        "workbook_views",
        ["workbook_id"],
        unique=False,
    )

    op.create_table(
        "datasources",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("current_revision", sa.Integer(), nullable=False),
        sa.Column("connection_type", sa.String(length=128), nullable=False),
        sa.Column("certified", sa.Boolean(), nullable=False),
        sa.Column("certified_by_id", sa.Integer(), nullable=True),
        sa.Column("certification_note", sa.Text(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["certified_by_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "site_id",
            "project_id",
            "name",
            name="uq_datasources_site_project_name",
        ),
    )
    op.create_index(
        "ix_datasources_site_id", "datasources", ["site_id"], unique=False
    )
    op.create_index(
        "ix_datasources_project_id",
        "datasources",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        "ix_datasources_owner_id", "datasources", ["owner_id"], unique=False
    )
    op.create_index(
        "ix_datasources_certified_by_id",
        "datasources",
        ["certified_by_id"],
        unique=False,
    )

    op.create_table(
        "datasource_revisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("datasource_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("publisher_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["datasource_id"], ["datasources.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["publisher_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "datasource_id",
            "number",
            name="uq_datasource_revisions_datasource_number",
        ),
    )
    op.create_index(
        "ix_datasource_revisions_datasource_id",
        "datasource_revisions",
        ["datasource_id"],
        unique=False,
    )
    op.create_index(
        "ix_datasource_revisions_publisher_id",
        "datasource_revisions",
        ["publisher_id"],
        unique=False,
    )

    op.create_table(
        "workbook_datasources",
        sa.Column("workbook_id", sa.Integer(), nullable=False),
        sa.Column("datasource_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["datasource_id"], ["datasources.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workbook_id"], ["workbooks.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("workbook_id", "datasource_id"),
    )
    op.create_index(
        "ix_workbook_datasources_workbook_id",
        "workbook_datasources",
        ["workbook_id"],
        unique=False,
    )
    op.create_index(
        "ix_workbook_datasources_datasource_id",
        "workbook_datasources",
        ["datasource_id"],
        unique=False,
    )

    op.create_table(
        "favorites",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("item_type", sa.String(length=32), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "item_type",
            "item_id",
            name="uq_favorites_user_item",
        ),
    )
    op.create_index(
        "ix_favorites_user_id", "favorites", ["user_id"], unique=False
    )
    op.create_index(
        "ix_favorites_site_id", "favorites", ["site_id"], unique=False
    )

    op.create_table(
        "usage_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column("item_type", sa.String(length=32), nullable=False),
        sa.Column("item_id", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("detail", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_usage_events_site_id", "usage_events", ["site_id"], unique=False
    )
    op.create_index(
        "ix_usage_events_user_id", "usage_events", ["user_id"], unique=False
    )
    op.create_index(
        "ix_usage_events_site_created_at",
        "usage_events",
        ["site_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_usage_events_user_created_at",
        "usage_events",
        ["user_id", "created_at"],
        unique=False,
    )

    op.create_table(
        "custom_views",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workbook_id", sa.Integer(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("view_name", sa.String(length=255), nullable=False),
        sa.Column("state", sa.JSON(), nullable=False),
        sa.Column("shared", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workbook_id"], ["workbooks.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workbook_id",
            "owner_id",
            "name",
            name="uq_custom_views_workbook_owner_name",
        ),
    )
    op.create_index(
        "ix_custom_views_workbook_id",
        "custom_views",
        ["workbook_id"],
        unique=False,
    )
    op.create_index(
        "ix_custom_views_owner_id", "custom_views", ["owner_id"], unique=False
    )

    op.create_table(
        "comments",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workbook_id", sa.Integer(), nullable=False),
        sa.Column("view_name", sa.String(length=255), nullable=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("deleted", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workbook_id"], ["workbooks.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_comments_workbook_id", "comments", ["workbook_id"], unique=False
    )
    op.create_index(
        "ix_comments_user_id", "comments", ["user_id"], unique=False
    )

    op.create_table(
        "auth_sessions",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("revoked", sa.Boolean(), nullable=False),
        sa.Column("user_agent", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["site_id"], ["sites.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_auth_sessions_user_id", "auth_sessions", ["user_id"], unique=False
    )
    op.create_index(
        "ix_auth_sessions_site_id", "auth_sessions", ["site_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_auth_sessions_site_id", table_name="auth_sessions")
    op.drop_index("ix_auth_sessions_user_id", table_name="auth_sessions")
    op.drop_table("auth_sessions")

    op.drop_index("ix_comments_user_id", table_name="comments")
    op.drop_index("ix_comments_workbook_id", table_name="comments")
    op.drop_table("comments")

    op.drop_index("ix_custom_views_owner_id", table_name="custom_views")
    op.drop_index("ix_custom_views_workbook_id", table_name="custom_views")
    op.drop_table("custom_views")

    op.drop_index(
        "ix_usage_events_user_created_at", table_name="usage_events"
    )
    op.drop_index(
        "ix_usage_events_site_created_at", table_name="usage_events"
    )
    op.drop_index("ix_usage_events_user_id", table_name="usage_events")
    op.drop_index("ix_usage_events_site_id", table_name="usage_events")
    op.drop_table("usage_events")

    op.drop_index("ix_favorites_site_id", table_name="favorites")
    op.drop_index("ix_favorites_user_id", table_name="favorites")
    op.drop_table("favorites")

    op.drop_index(
        "ix_workbook_datasources_datasource_id",
        table_name="workbook_datasources",
    )
    op.drop_index(
        "ix_workbook_datasources_workbook_id",
        table_name="workbook_datasources",
    )
    op.drop_table("workbook_datasources")

    op.drop_index(
        "ix_datasource_revisions_publisher_id",
        table_name="datasource_revisions",
    )
    op.drop_index(
        "ix_datasource_revisions_datasource_id",
        table_name="datasource_revisions",
    )
    op.drop_table("datasource_revisions")

    op.drop_index(
        "ix_datasources_certified_by_id", table_name="datasources"
    )
    op.drop_index("ix_datasources_owner_id", table_name="datasources")
    op.drop_index("ix_datasources_project_id", table_name="datasources")
    op.drop_index("ix_datasources_site_id", table_name="datasources")
    op.drop_table("datasources")

    op.drop_index(
        "ix_workbook_views_workbook_id", table_name="workbook_views"
    )
    op.drop_table("workbook_views")

    op.drop_index(
        "ix_workbook_revisions_publisher_id",
        table_name="workbook_revisions",
    )
    op.drop_index(
        "ix_workbook_revisions_workbook_id",
        table_name="workbook_revisions",
    )
    op.drop_table("workbook_revisions")

    op.drop_index("ix_workbooks_owner_id", table_name="workbooks")
    op.drop_index("ix_workbooks_project_id", table_name="workbooks")
    op.drop_index("ix_workbooks_site_id", table_name="workbooks")
    op.drop_table("workbooks")

    op.drop_index(
        "ix_permission_rules_site_id", table_name="permission_rules"
    )
    op.drop_table("permission_rules")

    op.drop_index("ix_projects_owner_id", table_name="projects")
    op.drop_index("ix_projects_parent_id", table_name="projects")
    op.drop_index("ix_projects_site_id", table_name="projects")
    op.drop_table("projects")

    op.drop_index("ix_group_users_user_id", table_name="group_users")
    op.drop_index("ix_group_users_group_id", table_name="group_users")
    op.drop_table("group_users")

    op.drop_index("ix_groups_site_id", table_name="groups")
    op.drop_table("groups")

    op.drop_index("ix_site_users_user_id", table_name="site_users")
    op.drop_index("ix_site_users_site_id", table_name="site_users")
    op.drop_table("site_users")

    op.drop_table("users")
    op.drop_table("sites")
