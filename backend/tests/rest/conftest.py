# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from tests.server.conftest import api, db, wb_content  # noqa: F401  (fixtures reused from M7)

V = "/api/3.22"


@pytest.fixture(autouse=True)
def _json_by_default(monkeypatch):
    """Tests written for the JSON shapes keep working: XML is the default only when Accept is not JSON."""
    from fastapi.testclient import TestClient
    orig = TestClient.__init__

    def init(self, *a, **kw):
        h = dict(kw.pop("headers", None) or {})
        h.setdefault("Accept", "application/json")
        orig(self, *a, headers=h, **kw)

    monkeypatch.setattr(TestClient, "__init__", init)


class Rest:
    """REST client helper: rest.as_("carol") signs in through the REST sign-in and sends X-Tableau-Auth."""

    def __init__(self, api):
        self.api = api
        self._c = {}
        self.site = str(api.site_id)

    def as_(self, name, password="pw"):
        from fastapi.testclient import TestClient
        if name not in self._c:
            c = TestClient(self.api.app, headers={"Accept": "application/json"})
            r = c.post(V + "/auth/signin", json={"credentials": {"name": name, "password": "admin" if name == "admin" else password,
                                                                "site": {"contentUrl": ""}}})
            assert r.status_code == 200, r.text
            c.headers["X-Tableau-Auth"] = r.json()["credentials"]["token"]
            self._c[name] = c
        return self._c[name]

    def url(self, path):
        return "%s/sites/%s%s" % (V, self.site, path)


@pytest.fixture
def rest(api):
    return Rest(api)


@pytest.fixture
def source_site(api):
    """Project Sales (carol owner) with workbooks W1, W2 (erin can Read W1 only) and published data source DS."""
    pid = api.project("Sales")
    api.grant("projects", pid, ("user", api.uid["carol"], ["Read", "Write"]), ("user", api.uid["erin"], ["Read"]))
    out = {"pid": pid}
    for name in ("W1", "W2", "W3"):
        r = api.as_("admin").post("/api/server/workbooks/publish", json={"name": name, "projectId": pid, "content": wb_content(name)})
        assert r.status_code == 201, r.text
        out[name] = r.json()["id"]
    r = api.as_("admin").post("/api/server/datasources/publish", json={"name": "DS", "projectId": pid, "content": {"name": "DS", "kind": "duckdb"}})
    assert r.status_code == 201, r.text
    out["DS"] = r.json()["id"]
    api.grant("workbooks", out["W1"], ("user", api.uid["erin"], ["Read"]))
    api.grant("datasources", out["DS"], ("user", api.uid["erin"], ["Read"]))
    for name in ("W2", "W3"):
        api.grant("workbooks", out[name], ("user", api.uid["erin"], ["Read"], "deny"))
    return out
