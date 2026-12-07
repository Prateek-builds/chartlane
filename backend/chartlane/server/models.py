# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SQLAlchemy models for sites, content, permissions and server sessions."""
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def utcnow() -> datetime:
    """Return the current UTC time as a naive datetime."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _new_session_id() -> str:
    return secrets.token_urlsafe(48)


class Site(Base):
    __tablename__ = "sites"
    __table_args__ = (
        sa.UniqueConstraint("content_url", name="uq_sites_content_url"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    name: Mapped[str] = mapped_column(sa.String(255))
    content_url: Mapped[str] = mapped_column(sa.String(255))
    state: Mapped[str] = mapped_column(sa.String(32), default="Active")
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    settings: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        sa.UniqueConstraint("username", "domain", name="uq_users_username_domain"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    username: Mapped[str] = mapped_column(sa.String(255))
    domain: Mapped[str] = mapped_column(sa.String(255), default="local")
    display_name: Mapped[str] = mapped_column(sa.String(255))
    email: Mapped[Optional[str]] = mapped_column(sa.String(320))
    auth_source: Mapped[str] = mapped_column(sa.String(32), default="local")
    password_hash: Mapped[Optional[str]] = mapped_column(sa.Text)
    server_admin: Mapped[bool] = mapped_column(sa.Boolean, default=False)
    active: Mapped[bool] = mapped_column(sa.Boolean, default=True)
    # My Account settings: {timeZone, language, startPage}
    preferences: Mapped[Dict[str, Any]] = mapped_column(
        sa.JSON, default=dict, server_default=sa.text("'{}'")
    )
    failed_logins: Mapped[int] = mapped_column(sa.Integer, default=0)
    locked_until: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    last_login: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class SiteUser(Base):
    __tablename__ = "site_users"
    __table_args__ = (
        sa.UniqueConstraint("site_id", "user_id", name="uq_site_users_site_user"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    site_role: Mapped[str] = mapped_column(sa.String(64))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    last_login: Mapped[Optional[datetime]] = mapped_column(sa.DateTime)


class Group(Base):
    __tablename__ = "groups"
    __table_args__ = (
        sa.UniqueConstraint(
            "site_id", "name", "domain", name="uq_groups_site_name_domain"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    domain: Mapped[str] = mapped_column(sa.String(255), default="local")
    source: Mapped[str] = mapped_column(sa.String(32), default="local")
    minimum_site_role: Mapped[Optional[str]] = mapped_column(sa.String(64))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class GroupUser(Base):
    __tablename__ = "group_users"

    group_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("groups.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )
    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    parent_id: Mapped[Optional[int]] = mapped_column(
        sa.Integer,
        sa.ForeignKey("projects.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    description: Mapped[str] = mapped_column(sa.Text, default="")
    owner_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id"),
        index=True,
    )
    content_permissions: Mapped[str] = mapped_column(
        sa.String(64), default="managed_by_owner"
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime, default=utcnow, onupdate=utcnow
    )


class PermissionRule(Base):
    __tablename__ = "permission_rules"
    __table_args__ = (
        sa.UniqueConstraint(
            "scope",
            "target_id",
            "grantee_type",
            "grantee_id",
            "capability",
            name="uq_permission_rules_target_grantee_capability",
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    scope: Mapped[str] = mapped_column(sa.String(32))
    target_id: Mapped[int] = mapped_column(sa.Integer)
    grantee_type: Mapped[str] = mapped_column(sa.String(16))
    grantee_id: Mapped[int] = mapped_column(sa.Integer)
    capability: Mapped[str] = mapped_column(sa.String(64))
    mode: Mapped[str] = mapped_column(sa.String(16))


class Workbook(Base):
    __tablename__ = "workbooks"
    __table_args__ = (
        sa.UniqueConstraint(
            "site_id", "project_id", "name", name="uq_workbooks_site_project_name"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    project_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("projects.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    description: Mapped[str] = mapped_column(sa.Text, default="")
    owner_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime, default=utcnow, onupdate=utcnow
    )
    current_revision: Mapped[int] = mapped_column(sa.Integer, default=1)
    tags: Mapped[List[str]] = mapped_column(sa.JSON, default=list)
    show_tabs: Mapped[bool] = mapped_column(sa.Boolean, default=True)
    size: Mapped[int] = mapped_column(sa.Integer, default=0)


class WorkbookRevision(Base):
    __tablename__ = "workbook_revisions"
    __table_args__ = (
        sa.UniqueConstraint(
            "workbook_id", "number", name="uq_workbook_revisions_workbook_number"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    workbook_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("workbooks.id", ondelete="CASCADE"),
        index=True,
    )
    number: Mapped[int] = mapped_column(sa.Integer)
    content: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)
    publisher_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    size: Mapped[int] = mapped_column(sa.Integer, default=0)
    comment: Mapped[str] = mapped_column(sa.Text, default="")


class WorkbookView(Base):
    __tablename__ = "workbook_views"

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    workbook_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("workbooks.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    kind: Mapped[str] = mapped_column(sa.String(32))
    position: Mapped[int] = mapped_column(sa.Integer, default=0)
    # Tags on a view (sheet or dashboard); they survive republishing the workbook (matched by view name).
    tags: Mapped[List[str]] = mapped_column(
        sa.JSON, default=list, server_default=sa.text("'[]'")
    )


class DataSource(Base):
    __tablename__ = "datasources"
    __table_args__ = (
        sa.UniqueConstraint(
            "site_id", "project_id", "name", name="uq_datasources_site_project_name"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    project_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("projects.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    description: Mapped[str] = mapped_column(sa.Text, default="")
    owner_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime, default=utcnow, onupdate=utcnow
    )
    current_revision: Mapped[int] = mapped_column(sa.Integer, default=1)
    connection_type: Mapped[str] = mapped_column(sa.String(128), default="")
    certified: Mapped[bool] = mapped_column(sa.Boolean, default=False)
    certified_by_id: Mapped[Optional[int]] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id"),
        index=True,
    )
    certification_note: Mapped[str] = mapped_column(sa.Text, default="")
    tags: Mapped[List[str]] = mapped_column(sa.JSON, default=list)
    size: Mapped[int] = mapped_column(sa.Integer, default=0)


class DataSourceRevision(Base):
    __tablename__ = "datasource_revisions"
    __table_args__ = (
        sa.UniqueConstraint(
            "datasource_id",
            "number",
            name="uq_datasource_revisions_datasource_number",
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    datasource_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("datasources.id", ondelete="CASCADE"),
        index=True,
    )
    number: Mapped[int] = mapped_column(sa.Integer)
    content: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)
    publisher_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    size: Mapped[int] = mapped_column(sa.Integer, default=0)
    comment: Mapped[str] = mapped_column(sa.Text, default="")


class WorkbookDataSource(Base):
    __tablename__ = "workbook_datasources"

    workbook_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("workbooks.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )
    datasource_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("datasources.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )


class Favorite(Base):
    __tablename__ = "favorites"
    __table_args__ = (
        sa.UniqueConstraint(
            "user_id", "item_type", "item_id", name="uq_favorites_user_item"
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    item_type: Mapped[str] = mapped_column(sa.String(32))
    item_id: Mapped[int] = mapped_column(sa.Integer)
    position: Mapped[int] = mapped_column(sa.Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class UsageEvent(Base):
    __tablename__ = "usage_events"
    __table_args__ = (
        sa.Index("ix_usage_events_site_created_at", "site_id", "created_at"),
        sa.Index("ix_usage_events_user_created_at", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    user_id: Mapped[Optional[int]] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    item_type: Mapped[str] = mapped_column(sa.String(32))
    item_id: Mapped[int] = mapped_column(sa.Integer)
    action: Mapped[str] = mapped_column(sa.String(32))
    detail: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class CustomView(Base):
    __tablename__ = "custom_views"
    __table_args__ = (
        sa.UniqueConstraint(
            "workbook_id",
            "owner_id",
            "name",
            name="uq_custom_views_workbook_owner_name",
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    workbook_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("workbooks.id", ondelete="CASCADE"),
        index=True,
    )
    owner_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    view_name: Mapped[str] = mapped_column(sa.String(255))
    state: Mapped[Dict[str, Any]] = mapped_column(sa.JSON, default=dict)
    shared: Mapped[bool] = mapped_column(sa.Boolean, default=False)
    # The owner's default custom view for this workbook view ("Make it my default"): applied when the view opens.
    is_default: Mapped[bool] = mapped_column(
        sa.Boolean, default=False, server_default=sa.false()
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime, default=utcnow, onupdate=utcnow
    )


class Comment(Base):
    __tablename__ = "comments"

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    workbook_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("workbooks.id", ondelete="CASCADE"),
        index=True,
    )
    view_name: Mapped[Optional[str]] = mapped_column(sa.String(255))
    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    body: Mapped[str] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    deleted: Mapped[bool] = mapped_column(sa.Boolean, default=False)


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id: Mapped[str] = mapped_column(
        sa.String(64), primary_key=True, default=_new_session_id
    )
    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    site_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("sites.id", ondelete="CASCADE"),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(sa.DateTime)
    revoked: Mapped[bool] = mapped_column(sa.Boolean, default=False)
    user_agent: Mapped[str] = mapped_column(sa.Text, default="")


class Collection(Base):
    """A named set of workbooks and data sources (Tableau Collections); private to its owner unless shared."""

    __tablename__ = "collections"
    __table_args__ = (
        sa.UniqueConstraint("site_id", "owner_id", "name", name="uq_collections_site_owner_name"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    site_id: Mapped[int] = mapped_column(sa.Integer, sa.ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    owner_id: Mapped[int] = mapped_column(sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(sa.String(255))
    description: Mapped[str] = mapped_column(sa.Text, default="")
    shared: Mapped[bool] = mapped_column(sa.Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)


class CollectionItem(Base):
    __tablename__ = "collection_items"
    __table_args__ = (
        sa.UniqueConstraint("collection_id", "item_type", "item_id", name="uq_collection_items_item"),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    collection_id: Mapped[int] = mapped_column(sa.Integer, sa.ForeignKey("collections.id", ondelete="CASCADE"), index=True)
    item_type: Mapped[str] = mapped_column(sa.String(32))
    item_id: Mapped[int] = mapped_column(sa.Integer)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime, default=utcnow)
