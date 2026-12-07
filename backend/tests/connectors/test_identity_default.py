# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""final-18: every route that stores a connector data source normalises connection.identity at save time."""
import json
import logging
from pathlib import Path

import duckdb
import pytest

from chartlane.connectors.connect_common import normalise_datasource_content as norm
from chartlane.server.errors import BadInput
from tests.server.conftest import api, db  # noqa: F401
from tests.rest.conftest import rest  # noqa: F401

CORPUS = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"


def ds(kind="postgres", **conn):
    return {"kind": kind, "connection": dict({"host": "h", "port": 5432, "database": "d"}, **conn), "table": "orders"}


# ---------------------------------------------------------------- the normaliser
@pytest.mark.parametrize("kind,conn,expected", [
    ("postgres", {}, "none"), ("postgres", {"identity": ""}, "none"), ("postgres", {"identity": None}, "none"),
    ("mysql", {"identity": "  "}, "none"), ("trino", {}, "none"), ("trino", {"identity": "impersonate"}, "impersonate"),
    ("exasol", {}, "none"), ("exasol", {"initial_sql": "EXECUTE SCRIPT s('[TableauServerUser]')"}, "initial_sql"),
    ("exasol", {"identity": "none", "initial_sql": "x"}, "none"), ("postgres", {"identity": "initial_sql", "initial_sql": "SET x"}, "initial_sql"),
    ("duckdb", {}, "none"),
])
def test_defaults(kind, conn, expected):
    out = norm(ds(kind, **conn))
    assert out["connection"]["identity"] == expected


def test_unknown_and_wrong_identity_rejected_with_allowed_values():
    with pytest.raises(BadInput) as e:
        norm(ds("postgres", identity="bogus"))
    assert all(v in e.value.detail for v in ("none", "impersonate", "initial_sql")) and "bogus" in e.value.detail
    with pytest.raises(BadInput) as e:
        norm(ds("postgres", identity="impersonate"))          # impersonation is Trino-only
    assert "Trino" in e.value.detail or "trino" in e.value.detail


def test_nested_importer_form_and_untouched_content():
    nested = {"datasource": ds("postgres"), "importer": {"x": 1}}
    out = norm(nested)
    assert out["datasource"]["connection"]["identity"] == "none" and out["importer"] == {"x": 1}
    for untouched in ({"name": "legacy"}, {"kind": "extract", "extract": {"enabled": True}}, {"datasource": {"kind": "extract"}}, {}):
        assert norm(untouched) == untouched
    src = ds("postgres")
    norm(src)
    assert "identity" not in src["connection"]                # input is not mutated
    assert norm({"kind": "postgres"})["connection"]["identity"] == "none"      # connection missing entirely


# ---------------------------------------------------------------- every route
def draft(db_kind="postgres"):
    return {"kind": db_kind, "connection": {"host": "h", "port": 5432, "database": "d", "schema": "", "initialSql": "", "options": {}},
            "table": "orders", "customSql": "", "parameters": [], "mode": "live", "extract": {"mode": "full", "key": ""}, "filters": []}


def stored_identity(api, ds_id):
    c = api.as_("admin").get("/api/server/datasources/%s/content" % ds_id).json()
    c = c.get("datasource", c)
    return c["connection"]["identity"]


def test_server_publish_route(api):
    pid = api.project("P")
    r = api.as_("admin").post("/api/server/datasources/publish", json={"name": "S1", "projectId": pid, "content": ds("postgres"), "connectionType": "postgres"})
    assert r.status_code == 201, r.text
    assert stored_identity(api, r.json()["id"]) == "none"
    bad = api.as_("admin").post("/api/server/datasources/publish", json={"name": "S2", "projectId": pid, "content": ds("postgres", identity="bogus"), "connectionType": "postgres"})
    assert bad.status_code == 422 and "none" in json.dumps(bad.json()) and "impersonate" in json.dumps(bad.json())
    ex = api.as_("admin").post("/api/server/datasources/publish", json={"name": "S3", "projectId": pid, "content": ds("exasol", initial_sql="EXECUTE SCRIPT s('[TableauServerUser]')"), "connectionType": "exasol"})
    assert stored_identity(api, ex.json()["id"]) == "initial_sql"


def test_connect_published_routes(api):
    pid = api.project("P")
    admin = api.as_("admin")
    r = admin.post("/api/connect/published", json={"draft": draft(), "projectId": pid, "name": "C1", "comment": ""})
    assert r.status_code in (200, 201), r.text
    assert stored_identity(api, r.json()["id"]) == "none"
    d = admin.get("/api/connect/published/%s" % r.json()["id"]).json()["draft"]
    d["connection"]["identity"] = ""
    assert admin.post("/api/connect/published/%s/revision" % r.json()["id"], json={"draft": d, "comment": "x"}).status_code == 200
    assert stored_identity(api, r.json()["id"]) == "none"
    d["connection"]["identity"] = "bogus"
    bad = admin.post("/api/connect/published/%s/revision" % r.json()["id"], json={"draft": d, "comment": "y"})
    assert bad.status_code == 422 and "none" in json.dumps(bad.json())
    d2 = draft("trino")
    d2["connection"]["identity"] = "impersonate"
    t = admin.post("/api/connect/published", json={"draft": d2, "projectId": pid, "name": "C2", "comment": ""})
    assert stored_identity(api, t.json()["id"]) == "impersonate"


def test_connect_datasources_route(api):
    r = api.as_("carol").post("/api/connect/datasources", json={"name": "D", "connection": {"kind": "postgres", "host": "h", "database": "d"}, "table": "orders"})
    assert r.status_code == 201 and r.json()["datasource"]["connection"]["identity"] == "none"
    bad = api.as_("carol").post("/api/connect/datasources", json={"name": "D2", "connection": {"kind": "postgres", "host": "h", "database": "d", "identity": "bogus"}, "table": "orders"})
    assert bad.status_code == 422 and "impersonate" in json.dumps(bad.json())


def test_rest_datasource_publish(api, rest):
    from tests.rest.test_publish import mixed
    pid = api.project("P")
    xml = '<tsRequest><datasource name="RestDS"><project id="%s"/></datasource></tsRequest>' % pid
    body, h = mixed(xml, "tableau_datasource", "ds.chartlane.json", json.dumps(ds("postgres")).encode())
    r = rest.as_("admin").post(rest.url("/datasources"), content=body, headers=h)
    assert r.status_code in (200, 201), r.text[:300]
    from tests.rest.conftest import Rest
    # find the new data source through the server API and check the stored identity
    items = api.as_("admin").get("/api/server/datasources?limit=100").json()
    items = items["items"] if isinstance(items, dict) else items
    mine = [i for i in items if i["name"] == "RestDS"][0]
    assert stored_identity(api, mine["id"]) == "none"


def test_importer_registration_route(api):
    pid = api.project("Imp")
    r = api.as_("admin").post("/api/server/workbooks/import", files={"file": ("postgres_join.twb", (CORPUS / "postgres_join.twb").read_bytes())}, data={"projectId": str(pid), "commit": "1"})
    assert r.status_code == 200, r.text
    items = api.as_("admin").get("/api/server/datasources?limit=100").json()
    items = items["items"] if isinstance(items, dict) else items
    assert items
    for i in items:
        c = api.as_("admin").get("/api/server/datasources/%s/content" % i["id"]).json()
        d = c.get("datasource", c)
        if d.get("kind") in ("postgres", "mysql", "trino", "exasol"):
            assert d["connection"]["identity"] in ("none", "impersonate", "initial_sql")


# ---------------------------------------------------------------- reads: legacy rows and the engine
def test_stored_empty_identity_is_none_with_a_warning_and_a_sheet_runs(caplog, monkeypatch):
    from chartlane.connectors import registry
    from chartlane.connectors.fake import FakeConnector
    from chartlane.data import run
    from chartlane.identity import ViewerContext
    monkeypatch.setitem(registry._FACTORIES, "postgres", lambda spec, credentials, viewer: FakeConnector(viewer=viewer))   # restored after the test
    run.close_pools()
    legacy = {"id": "ds_legacy", "kind": "postgres", "connection": {"host": "h", "identity": ""}, "table": "t", "dialect": "duckdb"}
    with caplog.at_level(logging.WARNING):
        cols, rows = run.build_engine({}, legacy, ViewerContext(username="ann", full_name="A")).execute("SELECT 1")
    assert any("ds_legacy" in r.getMessage() and "identity" in r.getMessage() for r in caplog.records)
    run.close_pools()
    bogus = dict(legacy, id="ds_bogus", connection={"host": "h", "identity": "bogus"})
    from chartlane.connectors.base import ConnectorError
    with pytest.raises(ConnectorError) as e:
        run.build_engine({}, bogus, ViewerContext(username="ann", full_name="A")).execute("SELECT 1")
    msg = str(e.value)
    assert "ds_bogus" in msg and "none" in msg and "impersonate" in msg and "initial_sql" in msg
    run.close_pools()
