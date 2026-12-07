# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The permission guard on the existing data routes (/api/query, /api/workbooks, /api/datasources, /api/import) and the viewer identity
reaching the query service."""
import io

import pytest

from .conftest import wb_content

Q = "/api/query"
SHEET = {"datasource": "ds1", "columns": [], "rows": [], "marks": {"type": "bar"}}


@pytest.fixture
def g(api, monkeypatch):
    """Workbook W in project Sales: erin (Explorer) has Read only, lee (Creator) has no grant. Dev mode is switched OFF."""
    seen = []

    def fake_run(workbook, sheet, datasource, viewer=None, parameter_values=None, selection=None, pools=None, extract_store=None):
        seen.append(viewer)
        return {"columns": [], "rows": [], "ms": 0, "warnings": []}

    import chartlane.api.query_runner as runner_mod
    original = runner_mod.run_sheet
    monkeypatch.setattr(runner_mod, "run_sheet", fake_run)
    api.undo_stub = lambda: monkeypatch.setattr(runner_mod, "run_sheet", original)
    pid = api.project("Sales")
    api.grant("projects", pid, ("user", api.uid["carol"], ["Read", "Write"]), ("user", api.uid["pat"], ["Read", "Write"]))
    r = api.as_("admin").post("/api/server/workbooks/publish", json={"name": "W", "projectId": pid, "content": wb_content("W")})
    assert r.status_code == 201
    wid = r.json()["id"]
    api.grant("workbooks", wid, ("user", api.uid["erin"], ["Read", "Filter"]), ("group", api.gid["analysts"], ["Read"]))
    for u in ("admin", "erin", "lee", "carol", "pat", "vic", "ada"):
        api.as_(u)                                              # sign in everyone while dev mode is still on
    monkeypatch.delenv("CHARTLANE_DEV")
    api.wid, api.pid, api.seen = wid, pid, seen
    return api


def body(g, **extra):
    d = {"workbook": {"datasources": [{"id": "ds1", "name": "Data"}], "calcs": [], "parameters": []}, "sheet": SHEET, "workbookId": g.wid}
    d.update(extra)
    return d


# ---------------------------------------------------------------- query
def test_query_matrix(g):
    assert g.as_("admin").post(Q, json=body(g)).status_code == 200
    assert g.as_("erin").post(Q, json=body(g)).status_code == 200            # View-only is enough
    r = g.as_("lee").post(Q, json=body(g))
    assert r.status_code == 403 and "permission" in r.json()["detail"].lower()
    assert g.anon().post(Q, json=body(g)).status_code == 401
    assert g.as_("vic").post(Q, json=body(g)).status_code == 200              # viewer via the analysts group (Read)


def test_query_unknown_workbook_and_by_name(g):
    assert g.as_("admin").post(Q, json=body(g, workbookId=999999)).status_code == 404
    b = body(g); del b["workbookId"]; b["workbookName"] = "W"
    assert g.as_("erin").post(Q, json=b).status_code == 200
    assert g.as_("lee").post(Q, json=b).status_code == 403


def test_adhoc_query_needs_an_authoring_role(g):
    b = body(g); del b["workbookId"]
    assert g.as_("lee").post(Q, json=b).status_code == 200      # Creator
    assert g.as_("erin").post(Q, json=b).status_code == 200     # Explorer (web authoring)
    assert g.as_("vic").post(Q, json=b).status_code == 403      # Viewer
    assert g.anon().post(Q, json=b).status_code == 401


def test_query_needs_connect_on_published_datasources(g):
    ds = g.as_("admin").post("/api/server/datasources/publish", json={"name": "DS", "projectId": g.pid, "content": {"name": "DS"}}).json()
    wb = g.as_("admin").post("/api/server/workbooks/publish", json={"name": "W2", "projectId": g.pid, "content": wb_content("W2", published=ds["id"])}).json()
    g.grant("workbooks", wb["id"], ("user", g.uid["erin"], ["Read"]))
    b = body(g, workbookId=wb["id"])
    assert g.as_("erin").post(Q, json=b).status_code == 403                 # Read on the workbook but no Connect on the data source
    g.grant("datasources", ds["id"], ("user", g.uid["erin"], ["Read", "Connect"]))
    assert g.as_("erin").post(Q, json=b).status_code == 200


def test_viewer_identity_reaches_the_query_service(g):
    g.seen.clear()
    assert g.as_("erin").post(Q, json=body(g)).status_code == 200
    v = g.seen[-1]
    assert v is not None and v.username == "erin" and v.site == "default" and v.domain == "local"
    assert v.groups == frozenset({"analysts", "All Users"}) and v.is_member_of("analysts") and v.full_name == "Erin"
    assert g.as_("admin").post(Q, json=body(g)).status_code == 200
    assert g.seen[-1].username == "admin"


# ---------------------------------------------------------------- workbooks
def test_workbook_routes_matrix(g):
    wb = "/api/workbooks/W"
    assert g.as_("erin").get(wb).status_code == 200 and g.as_("erin").get(wb).json()["sheets"]
    assert g.as_("lee").get(wb).status_code == 403
    assert g.as_("admin").get("/api/workbooks/Nope").status_code == 404
    assert g.anon().get(wb).status_code == 401
    new = wb_content("W", mark="line")
    assert g.as_("admin").put(wb, json=new).status_code == 200
    assert g.as_("erin").put(wb, json=new).status_code == 403
    assert g.as_("lee").put(wb, json=new).status_code == 403
    revs = g.as_("admin").get("/api/server/workbooks/%d/revisions" % g.wid).json()
    assert [r["number"] for r in revs] == [2, 1]                          # the editor's save is a new revision on the server
    assert g.as_("erin").delete(wb).status_code == 403
    assert g.as_("lee").delete(wb).status_code == 403
    assert g.as_("admin").delete(wb).status_code == 200
    assert g.as_("admin").get(wb).status_code == 404


def test_workbook_list_shows_only_readable(g):
    erin = g.as_("erin").get("/api/workbooks").json()
    assert [w["name"] for w in erin] == ["W"] and erin[0]["sheets"] == 2 and "updated" in erin[0]
    assert g.as_("lee").get("/api/workbooks").json() == []
    assert g.anon().get("/api/workbooks").status_code == 401


def test_new_workbook_through_the_legacy_route_needs_a_project_and_publish_rights(g):
    c = wb_content("Fresh")
    assert g.as_("carol").put("/api/workbooks/Fresh", json=c).status_code == 422                       # which project?
    assert g.as_("carol").put("/api/workbooks/Fresh?projectId=%d" % g.pid, json=c).status_code == 200
    assert g.as_("erin").put("/api/workbooks/Fresh2?projectId=%d" % g.pid, json=c).status_code == 403   # Explorer cannot publish
    assert g.as_("lee").put("/api/workbooks/Fresh3?projectId=%d" % g.pid, json=c).status_code in (403, 404)   # no Write on the project
    assert g.as_("carol").get("/api/workbooks/Fresh").status_code == 200                                # owner


def test_csrf_header_is_required_for_cookie_sessions_on_changes(g):
    from fastapi.testclient import TestClient
    c = TestClient(g.app)                                    # no X-ChartLane-Client header
    c.post("/api/server/auth/signin", json={"username": "admin", "password": "admin"})
    assert c.get("/api/workbooks").status_code == 200
    assert c.put("/api/workbooks/W", json=wb_content("W")).status_code == 403
    assert c.put("/api/workbooks/W", json=wb_content("W"), headers={"X-ChartLane-Client": "web"}).status_code == 200


# ---------------------------------------------------------------- data sources, functions, import
def csv_file():
    return {"file": ("t.csv", io.BytesIO(b"a,b\n1,2\n3,4\n"), "text/csv")}


def test_datasource_routes(g):
    assert g.as_("erin").get("/api/datasources").status_code == 200
    assert g.anon().get("/api/datasources").status_code == 401
    assert g.as_("erin").post("/api/datasources/upload", files=csv_file()).status_code == 403          # Explorer: not Creator
    assert g.as_("vic").post("/api/datasources/upload", files=csv_file()).status_code == 403
    r = g.as_("carol").post("/api/datasources/upload", files=csv_file())
    assert r.status_code == 200, r.text
    dsid = r.json()["id"]
    assert g.as_("erin").post("/api/datasources/connect", json={"kind": "duckdb", "url": "x", "table": "t", "mode": "live"}).status_code == 403
    assert g.as_("erin").post("/api/datasources/%s/refresh" % dsid).status_code == 403
    assert g.as_("erin").delete("/api/datasources/%s" % dsid).status_code == 403
    assert g.as_("erin").get("/api/datasources/%s/fields" % dsid).status_code == 200
    assert g.as_("carol").delete("/api/datasources/%s" % dsid).status_code == 200


def test_functions_and_validate_need_sign_in(g):
    assert g.as_("erin").get("/api/functions").status_code == 200
    assert g.anon().get("/api/functions").status_code == 401
    assert g.anon().post("/api/calc/validate", json={"datasource": "x", "formula": "1"}).status_code == 401


def test_import_needs_publish_rights(g):
    f = lambda: {"file": ("x.twbx", io.BytesIO(b""), "application/octet-stream")}
    assert g.anon().post("/api/import", files=f()).status_code == 401
    assert g.as_("erin").post("/api/import", files=f()).status_code == 403
    assert g.as_("vic").post("/api/import", files=f()).status_code == 403
    assert g.as_("pat").post("/api/import", files=f()).status_code == 400          # passes the guard, the empty file is refused


# ---------------------------------------------------------------- usage log and dev mode
def test_denied_calls_are_logged(g):
    g.as_("lee").post(Q, json=body(g))
    g.as_("erin").delete("/api/workbooks/W")
    log = g.as_("ada").get("/api/server/usage-log?action=denied").json()
    who = {(e["userName"], e["itemType"]) for e in log}
    assert ("lee", "workbook") in who and ("erin", "workbook") in who
    assert all(e["action"] == "denied" for e in log) and any(e["itemId"] == g.wid for e in log)
    assert g.as_("erin").delete("/api/workbooks/W").status_code == 403           # the denial itself is not rolled back with the request


def test_dev_mode_lets_anonymous_callers_through(g, monkeypatch, tmp_path):
    monkeypatch.setenv("CHARTLANE_DEV", "1")
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    c = g.anon()
    assert c.get("/api/functions").status_code == 200
    assert c.get("/api/workbooks").status_code == 200
    b = body(g); del b["workbookId"]
    assert c.post(Q, json=b).status_code == 200
    assert g.seen[-1].username == ""                                              # anonymous viewer


# ---------------------------------------------------------------- published data sources run through the engine entry point
def test_published_datasource_runs_on_its_connector_as_the_viewer(g, tmp_path):
    import duckdb
    g.undo_stub()
    path = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(path)
    con.execute("CREATE TABLE sales(Region VARCHAR, Sales DOUBLE)")
    con.execute("INSERT INTO sales VALUES ('East', 100.0), ('West', 250.0)")
    con.close()
    ds = g.as_("admin").post("/api/server/datasources/publish", json={"name": "WH", "projectId": g.pid, "connectionType": "duckdb",
         "content": {"kind": "duckdb", "connection": {"database": path}, "table": "sales"}}).json()
    wb = g.as_("admin").post("/api/server/workbooks/publish", json={"name": "Live", "projectId": g.pid, "content": wb_content("Live", published=ds["id"])}).json()
    g.grant("workbooks", wb["id"], ("user", g.uid["erin"], ["Read"]), ("user", g.uid["lee"], ["Read"]))
    g.grant("datasources", ds["id"], ("user", g.uid["erin"], ["Read", "Connect"]))
    who = {"field": "Who", "agg": "NONE", "discrete": True}
    b = {"workbookId": wb["id"],
         "workbook": {"datasources": [{"id": "ds1", "name": "WH", "published": {"id": ds["id"]}}], "calcs": [{"datasource": "ds1", "name": "Who", "formula": "USERNAME()"}], "parameters": []},
         "sheet": {"datasource": "ds1", "columns": [who], "rows": [{"field": "Sales", "agg": "SUM"}], "marks": {"type": "bar"}}}
    r = g.as_("erin").post(Q, json=b)
    assert r.status_code == 200, r.text
    assert r.json()["rows"][0][0] == "erin"                     # the signed-in user, evaluated by the compiler
    assert abs(sum(row[-1] for row in r.json()["rows"]) - 350.0) < 1e-6   # real rows from the connector
    assert g.as_("lee").post(Q, json=b).status_code == 403      # Read on the workbook but no Connect on the data source
    assert g.as_("vic").post(Q, json=b).status_code == 403      # no Read on the workbook
    b2 = dict(b); b2["workbook"] = {**b["workbook"], "datasources": [{"id": "ds1", "name": "WH", "published": {"id": 424242}}]}
    assert g.as_("erin").post(Q, json=b2).status_code in (403, 404, 422)   # unknown published data source
