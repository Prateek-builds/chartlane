# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Sign-in, sessions, CSRF, providers over HTTP."""
import pytest

from chartlane.server import auth_providers
from chartlane.server.auth_providers import ExternalIdentity

from .conftest import Api  # noqa: F401  (fixture `api` comes from conftest)


def signin(client, username, password):
    return client.post("/api/server/auth/signin", json={"username": username, "password": password})


def test_signin_sets_cookie_and_me_works(api):
    c = api.anon()
    r = signin(c, "carol", "pw")
    assert r.status_code == 200
    me = r.json()
    assert me["user"]["username"] == "carol" and me["siteRole"] == "Creator" and me["canPublish"] is True and me["isAdmin"] is False
    assert me["site"]["contentUrl"] == "default" and me["user"]["serverAdmin"] is False and "passwordHash" not in str(me) and "password" not in str(me).lower().replace("username", "")
    cookie = r.headers["set-cookie"].lower()
    assert "chartlane_session=" in cookie and "httponly" in cookie and "samesite=lax" in cookie and "secure" not in cookie
    assert c.get("/api/server/auth/me").json()["user"]["username"] == "carol"
    assert api.as_("vic").get("/api/server/auth/me").json()["groups"] == ["All Users", "analysts", "finance"] or \
        set(api.as_("vic").get("/api/server/auth/me").json()["groups"]) == {"All Users", "analysts", "finance"}


def test_admin_flags(api):
    me = api.as_("ada").get("/api/server/auth/me").json()
    assert me["isAdmin"] is True and me["siteRole"] == "SiteAdministratorCreator"
    me = api.as_("admin").get("/api/server/auth/me").json()
    assert me["user"]["serverAdmin"] is True and me["siteRole"] == "ServerAdministrator" and me["isAdmin"] is True
    assert api.as_("vic").get("/api/server/auth/me").json()["canPublish"] is False


def test_me_requires_sign_in(api):
    c = api.anon()
    r = c.get("/api/server/auth/me")
    assert r.status_code == 401 and "detail" in r.json()
    assert c.get("/api/server/projects").status_code == 401
    assert c.get("/api/server/workbooks").status_code == 401


def test_wrong_password_and_unknown_user_are_indistinguishable(api):
    c = api.anon()
    a, b = signin(c, "carol", "nope"), signin(c, "ghost", "nope")
    assert a.status_code == b.status_code == 401 and a.json() == b.json()
    assert "set-cookie" not in a.headers


def test_unlicensed_and_inactive_cannot_sign_in(api):
    c = api.anon()
    assert signin(c, "uma", "pw").status_code in (401, 403)
    assert c.get("/api/server/auth/me").status_code == 401
    r = api.as_("ada").patch("/api/server/users/%d" % api.uid["lee"], json={"active": False})
    assert r.status_code == 200
    assert signin(api.anon(), "lee", "pw").status_code == 401


def test_lockout_after_repeated_failures(api):
    c = api.anon()
    for _ in range(5):
        assert signin(c, "erin", "bad").status_code == 401
    assert signin(c, "erin", "pw").status_code == 401


def test_signout_revokes_the_session(api):
    c = api.anon()
    signin(c, "carol", "pw")
    token = c.cookies.get("chartlane_session")
    assert c.post("/api/server/auth/signout").status_code == 200
    assert c.get("/api/server/auth/me").status_code == 401
    d = api.anon()
    assert d.get("/api/server/auth/me", headers={"Authorization": "Bearer " + token}).status_code == 401   # the token itself is dead


def test_bearer_token_works(api):
    c = api.anon()
    signin(c, "carol", "pw")
    token = c.cookies.get("chartlane_session")
    d = api.anon()
    assert d.get("/api/server/auth/me", headers={"Authorization": "Bearer " + token}).json()["user"]["username"] == "carol"
    assert d.get("/api/server/auth/me", headers={"Authorization": "Bearer junk"}).status_code == 401


def test_csrf_header_required_for_changes(api):
    from fastapi.testclient import TestClient
    c = TestClient(api.app)                                   # no X-ChartLane-Client header
    assert signin(c, "ada", "pw").status_code == 200           # sign-in is exempt
    assert c.get("/api/server/projects").status_code == 200     # reads are fine
    r = c.post("/api/server/projects", json={"name": "X"})
    assert r.status_code == 403
    r = c.post("/api/server/projects", json={"name": "X"}, headers={"X-ChartLane-Client": "web"})
    assert r.status_code in (200, 201)


def test_providers_endpoint(api):
    assert api.anon().get("/api/server/auth/providers").json() == [{"id": "local"}]


def test_dev_admin_only_in_dev(tmp_path, monkeypatch):
    import os
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "nodev.db")); monkeypatch.setenv("CHARTLANE_SECRET", "t" * 48)
    from chartlane.server import bootstrap
    from chartlane.server import models as m
    bootstrap.reset_factories()
    with pytest.raises(RuntimeError):                                    # production without CHARTLANE_ADMIN_PASSWORD or LDAP: no silent admin-less server
        bootstrap.get_session_factory()
    monkeypatch.setenv("CHARTLANE_ADMIN_USER", "root"); monkeypatch.setenv("CHARTLANE_ADMIN_PASSWORD", "s3cret-pass")
    bootstrap.reset_factories()
    with bootstrap.get_session_factory()() as db:
        root = db.query(m.User).one()
        assert root.username == "root" and root.server_admin is True and root.password_hash and "s3cret" not in root.password_hash
    bootstrap.reset_factories()


class FakeLdap:
    name = "ldap"

    def authenticate(self, username, password):
        if username == "zed" and password == "zedpw":
            return ExternalIdentity(username="zed", full_name="Zed Zephyr", email="zed@example.org", domain="EXAMPLE",
                                    groups=frozenset({"finance", "bi-team"}), provider="ldap")
        return None


def test_ldap_sign_in_provisions_user_and_groups(api, monkeypatch):
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,local")
    monkeypatch.setattr(auth_providers, "build_providers", lambda settings: [FakeLdap()])
    c = api.anon()
    r = signin(c, "zed", "zedpw")
    assert r.status_code == 200
    me = r.json()
    assert me["user"]["username"] == "zed" and me["user"]["displayName"] == "Zed Zephyr" and me["siteRole"] == "Viewer"
    assert set(me["groups"]) == {"All Users", "finance", "bi-team"}
    assert signin(api.anon(), "zed", "wrong").status_code == 401
    assert signin(api.anon(), "carol", "pw").status_code == 200                      # local fallback still works
    ada = api.as_("ada")
    users = {u["username"]: u for u in ada.get("/api/server/users").json()}
    assert users["zed"]["siteRole"] == "Viewer"
    groups = {g["name"]: g for g in ada.get("/api/server/groups").json()}
    assert "bi-team" in groups                                                         # auto-created
    # group 'finance' was local: the LDAP identity must not have been added to the LOCAL group
    members = [u["username"] for u in ada.get("/api/server/groups/%d/members" % api.gid["finance"]).json()]
    assert "zed" not in members


def test_switch_site(api):
    admin = api.as_("admin")
    r = admin.post("/api/server/sites", json={"name": "Finance", "contentUrl": "finance"})
    assert r.status_code in (200, 201)
    sites = admin.get("/api/server/auth/me").json()["sites"]
    assert {s["contentUrl"] for s in sites} == {"default", "finance"}
    r = admin.post("/api/server/auth/switch-site", json={"site": "finance"})
    assert r.status_code == 200 and r.json()["site"]["contentUrl"] == "finance"
    assert admin.get("/api/server/auth/me").json()["site"]["contentUrl"] == "finance"
    assert admin.get("/api/server/projects").json() == []                            # separate site, separate content
    assert api.as_("carol").post("/api/server/auth/switch-site", json={"site": "finance"}).status_code in (403, 404)   # not a member
