# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Bootstrap, error mapping, CSRF check and the current-session dependency."""
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import bootstrap
from chartlane.server import models as m
from chartlane.server import security
from chartlane.server.config import get_settings
from chartlane.server.errors import BadInput, Conflict, Forbidden, NotFound, ServerError, TooLarge, Unauthorized


@pytest.fixture
def env(tmp_path, monkeypatch):
    import os
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "core.db"))
    monkeypatch.setenv("CHARTLANE_SECRET", "c" * 48)
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    bootstrap.reset_factories()
    yield tmp_path
    bootstrap.reset_factories()


def test_error_classes():
    for cls, status in [(Unauthorized, 401), (Forbidden, 403), (NotFound, 404), (Conflict, 409), (TooLarge, 413), (BadInput, 422)]:
        e = cls("why")
        assert isinstance(e, ServerError) and e.status == status and e.detail == "why"


def test_bootstrap_creates_default_site_all_users_and_dev_admin(env):
    f1 = bootstrap.get_session_factory()
    assert bootstrap.get_session_factory() is f1                                    # cached per URL
    with f1() as db:
        site = db.query(m.Site).one()
        assert (site.name, site.content_url) == ("Default", "default")
        assert db.query(m.Group).filter_by(site_id=site.id, name="All Users").count() == 1
        admin = db.query(m.User).one()
        assert admin.username == "admin" and admin.server_admin is True and security.verify_password("admin", admin.password_hash)
    bootstrap.reset_factories()
    f2 = bootstrap.get_session_factory()                                            # second start: nothing is duplicated
    with f2() as db:
        assert db.query(m.Site).count() == 1 and db.query(m.User).count() == 1
        assert db.query(m.Group).filter_by(name="All Users").count() == 1


def make_app():
    router = make_router()

    @router.get("/t/boom/{kind}")
    def boom(kind: str):
        raise {"nf": NotFound("nothing here"), "forbidden": Forbidden("no"), "conflict": Conflict("dup"), "bad": BadInput("bad"), "big": TooLarge("big"), "auth": Unauthorized("who")}[kind]

    @router.post("/t/change")
    def change():
        return {"ok": True}

    @router.get("/t/me")
    def me(cur: Current = Depends(current)):
        return {"user": cur.user.username, "site": cur.site.content_url, "role": cur.principal.site_role}

    @router.post("/auth/signin")
    def fake_signin():
        return {"ok": True}

    app = FastAPI()
    app.include_router(router)
    return app


def test_server_errors_become_json(env):
    c = TestClient(make_app())
    for kind, status in [("nf", 404), ("forbidden", 403), ("conflict", 409), ("bad", 422), ("big", 413), ("auth", 401)]:
        r = c.get("/api/server/t/boom/" + kind)
        assert r.status_code == status and set(r.json()) == {"detail"}


def test_csrf_header(env):
    c = TestClient(make_app())
    assert c.post("/api/server/t/change").status_code == 403
    assert c.post("/api/server/t/change", headers={"X-ChartLane-Client": "web"}).status_code == 200
    assert c.post("/api/server/t/change", headers={"X-ChartLane-Client": "evil"}).status_code == 403
    assert c.post("/api/server/auth/signin").status_code == 200                       # sign-in is exempt
    assert c.get("/api/server/t/boom/nf").status_code == 404                           # reads need no header


def test_current_reads_cookie_and_bearer(env):
    factory = bootstrap.get_session_factory()
    with factory() as db:
        site = db.query(m.Site).one()
        u = m.User(username="carol", display_name="Carol", auth_source="local")
        db.add(u); db.flush()
        db.add(m.SiteUser(site_id=site.id, user_id=u.id, site_role="Creator")); db.commit()
        token, _ = security.issue_session(db, u, site.id, get_settings()); db.commit()
    c = TestClient(make_app())
    assert c.get("/api/server/t/me").status_code == 401
    assert c.get("/api/server/t/me", headers={"Authorization": "Bearer " + token}).json() == {"user": "carol", "site": "default", "role": "Creator"}
    assert c.get("/api/server/t/me", cookies={"chartlane_session": token}).json()["user"] == "carol"
    assert c.get("/api/server/t/me", cookies={"chartlane_session": token + "x"}).status_code == 401


def test_unlicensed_user_with_valid_token_gets_401(env):
    factory = bootstrap.get_session_factory()
    with factory() as db:
        site = db.query(m.Site).one()
        u = m.User(username="uma", display_name="Uma", auth_source="local")
        db.add(u); db.flush()
        db.add(m.SiteUser(site_id=site.id, user_id=u.id, site_role="Unlicensed")); db.commit()
        token, _ = security.issue_session(db, u, site.id, get_settings()); db.commit()
    assert TestClient(make_app()).get("/api/server/t/me", headers={"Authorization": "Bearer " + token}).status_code == 401


def test_get_db_commits_on_success_and_rolls_back_on_error(env):
    router = make_router()

    @router.post("/t/add/{ok}")
    def add(ok: int, db=Depends(get_db)):
        db.add(m.Site(name="S%d" % ok, content_url="s%d" % ok)); db.flush()
        if not ok:
            raise Conflict("nope")
        return {"ok": True}

    app = FastAPI(); app.include_router(router)
    c = TestClient(app, headers={"X-ChartLane-Client": "web"})
    assert c.post("/api/server/t/add/1").status_code == 200
    assert c.post("/api/server/t/add/0").status_code == 409
    with bootstrap.get_session_factory()() as db:
        assert {s.content_url for s in db.query(m.Site)} == {"default", "s1"}
