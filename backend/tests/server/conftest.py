# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared fixtures for the M7 server tests."""
import pytest
from sqlalchemy.orm import Session

from chartlane.server import models as m
from chartlane.server.db import init_db, make_engine


@pytest.fixture
def db():
    engine = make_engine("sqlite://")
    init_db(engine)
    session = Session(engine)
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def mkuser(db, name, role=None, site=None, server_admin=False, password=None, source="local", domain="local"):
    from chartlane.server.security import hash_password
    u = m.User(username=name, domain=domain, display_name=name.title(), email=name + "@example.org", auth_source=source,
               password_hash=hash_password(password) if password else None, server_admin=server_admin)
    db.add(u)
    db.flush()
    if role and site is not None:
        db.add(m.SiteUser(site_id=site.id, user_id=u.id, site_role=role))
    db.flush()
    return u


def mkproject(db, site, name, owner, parent=None, mode="managed_by_owner"):
    p = m.Project(site_id=site.id, parent_id=parent.id if parent else None, name=name, owner_id=owner.id, content_permissions=mode)
    db.add(p)
    db.flush()
    return p


def sample_content(name):
    return {"chartlane": "0.1", "name": name, "datasources": [], "sheets": {"Sheet 1": {"marks": {"type": "bar"}}},
            "dashboards": {}, "order": ["Sheet 1"]}


def mkworkbook(db, site, project, name, owner, content=None):
    content = content or sample_content(name)
    wb = m.Workbook(site_id=site.id, project_id=project.id, name=name, owner_id=owner.id, current_revision=1, tags=[], size=10)
    db.add(wb)
    db.flush()
    db.add(m.WorkbookRevision(workbook_id=wb.id, number=1, content=content, publisher_id=owner.id, size=10, comment=""))
    db.flush()
    return wb


def mkdatasource(db, site, project, name, owner):
    ds = m.DataSource(site_id=site.id, project_id=project.id, name=name, owner_id=owner.id, current_revision=1, tags=[], size=10)
    db.add(ds)
    db.flush()
    db.add(m.DataSourceRevision(datasource_id=ds.id, number=1, content={"name": name}, publisher_id=owner.id, size=10, comment=""))
    db.flush()
    return ds


def set_rules(db, site, scope, target_id, *triples):
    """set_rules(db, site, 'workbook', wb.id, ('user', uid, 'Read'), ('group', gid, 'Write', 'deny'))"""
    from chartlane.server import access
    from chartlane.server.permissions import Rule
    out = [Rule(t[0], t[1], t[2], t[3] if len(t) > 3 else "allow") for t in triples]
    access.set_rules(db, site.id, scope, target_id, out)
    return out


class World:
    """A small test world. Site `site` (default) and `other`. Users: ada (SiteAdministratorCreator), sam (server admin, no site row),
    carol (Creator, owns every project and item), pat (ExplorerCanPublish), erin (Explorer), vic (Viewer), uma (Unlicensed),
    lee (Creator), olga (Creator, only in `other`). Groups: analysts {erin, vic}, finance {vic, pat, lee}, plus built-in All Users.
    Projects: sales > reports (customisable); locked > locked_sub (locked_to_project); frozen > frozen_own (frozen is
    locked_to_project_without_nested, frozen_own customisable). `w.p(user)` gives the user's Principal on `site`."""


@pytest.fixture
def world(db):
    w = World()
    w.db = db
    w.site = m.Site(name="Default", content_url="default")
    w.other = m.Site(name="Other", content_url="other")
    db.add_all([w.site, w.other])
    db.flush()
    S = w.site
    w.ada = mkuser(db, "ada", "SiteAdministratorCreator", S)
    w.sam = mkuser(db, "sam", None, None, server_admin=True)
    w.carol = mkuser(db, "carol", "Creator", S)
    w.pat = mkuser(db, "pat", "ExplorerCanPublish", S)
    w.erin = mkuser(db, "erin", "Explorer", S)
    w.vic = mkuser(db, "vic", "Viewer", S)
    w.uma = mkuser(db, "uma", "Unlicensed", S)
    w.lee = mkuser(db, "lee", "Creator", S)
    w.olga = mkuser(db, "olga", "Creator", w.other)
    from chartlane.server import access
    w.all_users = access.ensure_all_users_group(db, S.id)
    w.analysts = m.Group(site_id=S.id, name="analysts", source="local")
    w.finance = m.Group(site_id=S.id, name="finance", source="local")
    db.add_all([w.analysts, w.finance])
    db.flush()
    for u, g in [(w.erin, w.analysts), (w.vic, w.analysts), (w.vic, w.finance), (w.pat, w.finance), (w.lee, w.finance)]:
        db.add(m.GroupUser(group_id=g.id, user_id=u.id))
    db.flush()
    w.sales = mkproject(db, S, "Sales", w.carol)
    w.reports = mkproject(db, S, "Reports", w.carol, parent=w.sales)
    w.locked = mkproject(db, S, "Locked", w.carol, mode="locked_to_project")
    w.locked_sub = mkproject(db, S, "LockedSub", w.carol, parent=w.locked)
    w.frozen = mkproject(db, S, "Frozen", w.carol, mode="locked_to_project_without_nested")
    w.frozen_own = mkproject(db, S, "FrozenOwn", w.carol, parent=w.frozen)
    w.p = lambda u: access.principal_for(db, u, S.id)
    return w


# ---------------------------------------------------------------- HTTP level
class Api:
    """HTTP test world on the real app with a temp SQLite file. Sign-in as any user with api.as_("carol").
    Users (password "pw"): ada SiteAdministratorCreator, carol Creator, pat ExplorerCanPublish, erin Explorer, vic Viewer, uma Unlicensed, lee Creator.
    Dev server admin: admin/admin (CHARTLANE_DEV=1). Groups: analysts {erin, vic}, finance {vic, pat, lee}. api.uid[name], api.gid[name], api.site_id."""

    def __init__(self, app, factory, site_id, uid, gid):
        self.app, self.factory, self.site_id, self.uid, self.gid = app, factory, site_id, uid, gid
        self._clients = {}

    def as_(self, name, password="pw"):
        from fastapi.testclient import TestClient
        if name not in self._clients:
            c = TestClient(self.app, headers={"X-ChartLane-Client": "web"})
            r = c.post("/api/server/auth/signin", json={"username": name, "password": password if name != "admin" else "admin"})
            assert r.status_code == 200, (name, r.status_code, r.text)
            self._clients[name] = c
        return self._clients[name]

    def anon(self):
        from fastapi.testclient import TestClient
        return TestClient(self.app, headers={"X-ChartLane-Client": "web"})

    # convenience used by many tests
    def project(self, name, parent=None, mode="managed_by_owner", as_="admin"):
        body = {"name": name, "contentPermissions": mode}
        if parent:
            body["parentId"] = parent
        r = self.as_(as_).post("/api/server/projects", json=body)
        assert r.status_code in (200, 201), r.text
        return r.json()["id"]

    def grant(self, kind, item_id, *rules, as_="admin"):
        """grant("projects", pid, ("group", gid, ["Read", "Write"]), ("user", uid, ["Delete"], "deny"))"""
        out = []
        for t in rules:
            mode = t[3] if len(t) > 3 else "allow"
            out.append({"granteeType": t[0], "granteeId": t[1], "capabilities": {c: mode for c in t[2]}})
        r = self.as_(as_).put("/api/server/%s/%s/permissions" % (kind, item_id), json={"rules": out})
        assert r.status_code == 200, r.text

    def default_grant(self, project_id, kind, *rules, as_="admin"):
        out = [{"granteeType": t[0], "granteeId": t[1], "capabilities": {c: (t[3] if len(t) > 3 else "allow") for c in t[2]}} for t in rules]
        r = self.as_(as_).put("/api/server/projects/%s/default-permissions/%s" % (project_id, kind), json={"rules": out})
        assert r.status_code == 200, r.text


@pytest.fixture
def api(tmp_path, monkeypatch):
    import os
    pg_url = os.environ.get("CHARTLANE_TEST_PG_URL")
    for k in list(os.environ):
        if k.startswith("CHARTLANE_"):
            monkeypatch.delenv(k)
    if pg_url:
        os.environ["CHARTLANE_TEST_PG_URL"] = pg_url
    pg = os.environ.get("CHARTLANE_TEST_PG_URL")      # optional: run the HTTP tests on Postgres (Alembic migration included)
    if pg:
        from sqlalchemy import create_engine, text
        eng = create_engine(pg)
        with eng.begin() as conn:
            conn.execute(text("DROP SCHEMA public CASCADE"))
            conn.execute(text("CREATE SCHEMA public"))
        eng.dispose()
    monkeypatch.setenv("CHARTLANE_DB_URL", pg or "sqlite:///%s" % (tmp_path / "api.db"))
    monkeypatch.setenv("CHARTLANE_SECRET", "t" * 48)
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    from chartlane.server import bootstrap
    bootstrap.reset_factories()
    factory = bootstrap.get_session_factory()
    uid, gid = {}, {}
    with factory() as db:
        site = db.query(m.Site).filter_by(content_url="default").one()
        for name, role in [("ada", "SiteAdministratorCreator"), ("carol", "Creator"), ("pat", "ExplorerCanPublish"), ("erin", "Explorer"),
                           ("vic", "Viewer"), ("uma", "Unlicensed"), ("lee", "Creator")]:
            uid[name] = mkuser(db, name, role, site, password="pw").id
        for gname, members in [("analysts", ["erin", "vic"]), ("finance", ["vic", "pat", "lee"])]:
            g = m.Group(site_id=site.id, name=gname, source="local")
            db.add(g)
            db.flush()
            gid[gname] = g.id
            for n in members:
                db.add(m.GroupUser(group_id=g.id, user_id=uid[n]))
        admin = db.query(m.User).filter_by(username="admin").one()
        uid["admin"] = admin.id
        site_id = site.id
        db.commit()
    from chartlane.app import app
    yield Api(app, factory, site_id, uid, gid)
    bootstrap.reset_factories()


def wb_content(name="Sales", sheets=("Sheet 1", "Sheet 2"), dashboards=("Overview",), published=None, mark="bar"):
    """A minimal Workbook JSON. `published` = id of a published data source this workbook uses."""
    ds = {"id": "ds1", "name": "Data"}
    if published is not None:
        ds["published"] = {"id": published}
    return {"chartlane": "0.1", "name": name, "datasources": [ds], "calcs": [], "parameters": [],
            "sheets": {s: {"datasource": "ds1", "columns": [], "rows": [], "marks": {"type": mark}} for s in sheets},
            "dashboards": {d: {"size": {"mode": "automatic"}, "zones": [], "actions": []} for d in dashboards},
            "order": list(sheets) + list(dashboards)}
