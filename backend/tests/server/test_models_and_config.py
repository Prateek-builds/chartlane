# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Repository models, db helpers and settings."""
import datetime as dt

import pytest
from sqlalchemy import delete, inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from chartlane.server import models as m
from chartlane.server.config import get_settings
from chartlane.server.db import Base, init_db, make_engine

EXPECTED = {"sites", "users", "site_users", "groups", "group_users", "projects", "permission_rules", "workbooks", "workbook_revisions",
            "workbook_views", "datasources", "datasource_revisions", "workbook_datasources", "favorites", "usage_events", "custom_views",
            "comments", "auth_sessions"}


def test_tables_exist(db):
    names = set(inspect(db.get_bind()).get_table_names())
    assert EXPECTED <= names, EXPECTED - names
    assert EXPECTED <= set(Base.metadata.tables)


def test_init_db_is_idempotent(db):
    init_db(db.get_bind())
    init_db(db.get_bind())


def test_utcnow_is_naive_utc():
    now = m.utcnow()
    assert now.tzinfo is None and abs((dt.datetime.utcnow() - now).total_seconds()) < 5


def test_defaults_and_roundtrip(db):
    site = m.Site(name="Default", content_url="default")
    db.add(site); db.flush()
    assert site.state == "Active" and site.settings == {} and site.created_at is not None
    u = m.User(username="ann", display_name="Ann", auth_source="local")
    db.add(u); db.flush()
    assert u.domain == "local" and u.active is True and u.failed_logins == 0 and u.server_admin is False and u.locked_until is None
    p = m.Project(site_id=site.id, name="P", owner_id=u.id)
    db.add(p); db.flush()
    assert p.content_permissions == "managed_by_owner" and p.parent_id is None and p.description == ""
    content = {"chartlane": "0.1", "sheets": {"S": {"filters": [{"values": ["é", "日本"]}]}}, "n": 1.5}
    wb = m.Workbook(site_id=site.id, project_id=p.id, name="W", owner_id=u.id, current_revision=1, size=1)
    db.add(wb); db.flush()
    assert wb.tags == [] and wb.show_tabs is True
    db.add(m.WorkbookRevision(workbook_id=wb.id, number=1, content=content, publisher_id=u.id, size=1, comment=""))
    db.commit()
    db.expire_all()
    assert db.scalar(select(m.WorkbookRevision.content)) == content
    s = m.AuthSession(id="abc", user_id=u.id, site_id=site.id, expires_at=m.utcnow() + dt.timedelta(hours=1))
    db.add(s); db.commit()
    assert s.revoked is False and s.user_agent == ""


def test_unique_constraints(db):
    site = m.Site(name="S", content_url="s"); db.add(site); db.flush()
    db.add(m.User(username="a", display_name="A", auth_source="local")); db.commit()
    db.add(m.User(username="a", domain="corp", display_name="A", auth_source="ldap")); db.flush()   # other domain is fine
    db.add(m.User(username="a", display_name="A2", auth_source="local"))
    with pytest.raises(IntegrityError):
        db.flush()
    db.rollback()
    assert db.query(m.Site).count() == 1
    db.add(m.Site(name="S", content_url="s"))
    with pytest.raises(IntegrityError):
        db.flush()


def test_workbook_name_unique_per_project(db):
    site = m.Site(name="S", content_url="s"); u = m.User(username="a", display_name="A", auth_source="local"); db.add_all([site, u]); db.flush()
    p = m.Project(site_id=site.id, name="P", owner_id=u.id); db.add(p); db.flush()
    db.add(m.Workbook(site_id=site.id, project_id=p.id, name="W", owner_id=u.id, current_revision=1, size=1)); db.flush()
    db.add(m.Workbook(site_id=site.id, project_id=p.id, name="W", owner_id=u.id, current_revision=1, size=1))
    with pytest.raises(IntegrityError):
        db.flush()


def test_permission_rule_unique(db):
    site = m.Site(name="S", content_url="s"); db.add(site); db.flush()
    kw = dict(site_id=site.id, scope="workbook", target_id=1, grantee_type="user", grantee_id=1, capability="Read", mode="allow")
    db.add(m.PermissionRule(**kw)); db.flush()
    db.add(m.PermissionRule(**kw))
    with pytest.raises(IntegrityError):
        db.flush()


def test_foreign_keys_are_enforced_and_cascade(db):
    site = m.Site(name="S", content_url="s"); u = m.User(username="a", display_name="A", auth_source="local"); db.add_all([site, u]); db.flush()
    p = m.Project(site_id=site.id, name="P", owner_id=u.id); db.add(p); db.flush()
    wb = m.Workbook(site_id=site.id, project_id=p.id, name="W", owner_id=u.id, current_revision=1, size=1); db.add(wb); db.flush()
    db.add(m.WorkbookRevision(workbook_id=wb.id, number=1, content={}, publisher_id=u.id, size=1, comment=""))
    db.add(m.WorkbookView(workbook_id=wb.id, name="S1", kind="sheet", position=0))
    db.add(m.Comment(workbook_id=wb.id, user_id=u.id, body="hi"))
    db.commit()
    db.execute(delete(m.Workbook).where(m.Workbook.id == wb.id)); db.commit()
    assert db.scalar(select(m.WorkbookRevision.id)) is None
    assert db.scalar(select(m.WorkbookView.id)) is None
    assert db.scalar(select(m.Comment.id)) is None
    db.add(m.Workbook(site_id=site.id, project_id=9999, name="Orphan", owner_id=u.id, current_revision=1, size=1))
    with pytest.raises(IntegrityError):
        db.flush()


def test_file_database_url(tmp_path):
    engine = make_engine("sqlite:///%s" % (tmp_path / "x.db"))
    init_db(engine)
    with Session(engine) as s:
        s.add(m.Site(name="S", content_url="s")); s.commit()
    with Session(make_engine("sqlite:///%s" % (tmp_path / "x.db"))) as s:
        assert s.scalar(select(m.Site.name)) == "S"


# ---------- settings ----------
def test_settings_defaults(monkeypatch, tmp_path):
    for k in list(__import__("os").environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    s = get_settings()
    assert s.db_url == "sqlite:///%s" % (tmp_path / "server.db")
    assert s.session_hours == 12 and s.cookie_secure is False and s.auth_providers == ["local"]
    assert s.ldap_default_role == "Viewer" and s.ldap_nested == "recursive" and s.ldap_auto_create_groups is True and s.dev is False
    assert s.secret and len(s.secret) >= 32


def test_settings_from_env(monkeypatch):
    monkeypatch.setenv("CHARTLANE_DB_URL", "postgresql+psycopg2://u:p@db/chartlane")
    monkeypatch.setenv("CHARTLANE_SECRET", "s" * 40); monkeypatch.setenv("CHARTLANE_SESSION_HOURS", "3"); monkeypatch.setenv("CHARTLANE_COOKIE_SECURE", "1")
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap, local"); monkeypatch.setenv("CHARTLANE_DEV", "1")
    monkeypatch.setenv("CHARTLANE_LDAP_URI", "ldaps://ad.example.org"); monkeypatch.setenv("CHARTLANE_LDAP_NESTED", "matching_rule")
    monkeypatch.setenv("CHARTLANE_LDAP_AUTO_CREATE_GROUPS", "false"); monkeypatch.setenv("CHARTLANE_LDAP_DOMAIN", "EXAMPLE")
    s = get_settings()
    assert s.db_url.startswith("postgresql+psycopg2://") and s.secret == "s" * 40 and s.session_hours == 3 and s.cookie_secure is True
    assert s.auth_providers == ["ldap", "local"] and s.dev is True
    assert s.ldap_uri == "ldaps://ad.example.org" and s.ldap_nested == "matching_rule" and s.ldap_auto_create_groups is False and s.ldap_domain == "EXAMPLE"
    assert get_settings().secret == "s" * 40


def test_generated_secret_is_random_per_call_when_unset(monkeypatch):
    monkeypatch.delenv("CHARTLANE_SECRET", raising=False)
    assert get_settings().secret
