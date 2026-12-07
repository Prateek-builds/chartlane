# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Bootstrap admin in user lists, quotas count it, fail-loud first run (M18 final-10;."""
import pytest

from chartlane.server import bootstrap, models as m

S = "/api/server"


def test_admin_is_listed_with_the_server_administrator_role(api):
    users = api.as_("ada").get(S + "/users").json()
    admin = [u for u in users if u["username"] == "admin"]
    assert len(admin) == 1 and admin[0]["siteRole"] == "ServerAdministrator" and admin[0]["active"] is True
    assert len(users) == 8
    me = api.as_("admin").get(S + "/auth/me").json()
    assert me["siteRole"] == "ServerAdministrator" and me["user"]["serverAdmin"] is True          # still a server admin everywhere
    assert [u["username"] for u in api.as_("ada").get(S + "/users?role=ServerAdministrator").json()] == ["admin"]


def test_the_admin_can_change_their_own_password(api):
    uid = api.uid["admin"]
    assert api.as_("admin").post("%s/users/%d/password" % (S, uid), json={"password": "Chang3d-pass"}).status_code in (200, 204)
    assert api.anon().post(S + "/auth/signin", json={"username": "admin", "password": "Chang3d-pass"}).status_code == 200


def test_server_admins_are_members_of_new_sites(api):
    admin = api.as_("admin")
    admin.post(S + "/sites", json={"name": "Other", "contentUrl": "other"})
    admin.post(S + "/auth/switch-site", json={"site": "other"})
    assert [u["username"] for u in admin.get(S + "/users").json()] == ["admin"]


def test_user_quota_counts_the_admin(api):
    admin = api.as_("admin")
    n = len(admin.get(S + "/users").json())
    assert admin.patch("%s/sites/%d" % (S, api.site_id), json={"limits": {"maxUsers": n}}).status_code == 200
    r = api.as_("ada").post(S + "/users", json={"username": "extra", "displayName": "E", "password": "Passw0rd!x", "siteRole": "Viewer"})
    assert r.status_code == 409


def test_existing_server_admin_without_membership_is_repaired_at_start(tmp_path, monkeypatch):
    import os
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "r.db")); monkeypatch.setenv("CHARTLANE_SECRET", "r" * 48); monkeypatch.setenv("CHARTLANE_DEV", "1")
    bootstrap.reset_factories()
    f = bootstrap.get_session_factory()
    with f() as db:
        db.query(m.SiteUser).delete(); db.commit()                       # an installation created before this fix
    bootstrap.reset_factories()
    with bootstrap.get_session_factory()() as db:
        row = db.query(m.SiteUser).one()
        assert row.site_role == "ServerAdministrator"
    bootstrap.reset_factories()


# ---------------------------------------------------------------- first run in production
@pytest.fixture
def prod(tmp_path, monkeypatch):
    import os
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "p.db")); monkeypatch.setenv("CHARTLANE_SECRET", "p" * 48)
    bootstrap.reset_factories()
    yield
    bootstrap.reset_factories()


def test_production_without_admin_password_or_ldap_fails_loudly(prod):
    with pytest.raises(RuntimeError) as e:
        bootstrap.get_session_factory()
    assert "CHARTLANE_ADMIN_PASSWORD" in str(e.value) and "CHARTLANE_AUTH" in str(e.value)


def test_production_with_an_admin_password_or_ldap_starts(prod, monkeypatch):
    monkeypatch.setenv("CHARTLANE_ADMIN_USER", "root"); monkeypatch.setenv("CHARTLANE_ADMIN_PASSWORD", "s3cret-pass-1")
    with bootstrap.get_session_factory()() as db:
        assert db.query(m.User).filter_by(username="root", server_admin=True).count() == 1
    bootstrap.reset_factories(); monkeypatch.delenv("CHARTLANE_ADMIN_USER"); monkeypatch.delenv("CHARTLANE_ADMIN_PASSWORD")
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,local"); monkeypatch.setenv("CHARTLANE_LDAP_URI", "ldap://x")
    bootstrap.get_session_factory()                                          # LDAP supplies the administrators: no local admin needed


def test_an_existing_installation_with_an_admin_keeps_starting(prod, monkeypatch):
    monkeypatch.setenv("CHARTLANE_ADMIN_USER", "root"); monkeypatch.setenv("CHARTLANE_ADMIN_PASSWORD", "s3cret-pass-1")
    bootstrap.get_session_factory(); bootstrap.reset_factories()
    monkeypatch.delenv("CHARTLANE_ADMIN_USER"); monkeypatch.delenv("CHARTLANE_ADMIN_PASSWORD")
    bootstrap.get_session_factory()                                          # the admin exists already: the password variable is only needed once
