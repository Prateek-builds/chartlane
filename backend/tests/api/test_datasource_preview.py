# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-datasource-4: the Data Source tab previews rows of published and connector sources, or says why not."""
import duckdb
import pytest

from tests.server.conftest import api, db  # noqa: F401


@pytest.fixture
def dbfile(tmp_path):
    p = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(p)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1,'East',10.5::DOUBLE),(2,'West',20.0::DOUBLE),(3,'East',5.25::DOUBLE)) v(id,region,sales)")
    con.close()
    return p


def publish(api, dbfile, content=None, name="Warehouse", pid=None):
    pid = pid or api.project("P")
    content = content or {"kind": "duckdb", "connection": {"database": dbfile, "identity": "none"}, "table": "orders"}
    r = api.as_("admin").post("/api/server/datasources/publish", json={"name": name, "projectId": pid, "content": content, "connectionType": content["kind"]})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def wb(did):
    return {"datasources": [{"id": "ds1", "name": "Warehouse", "published": {"id": did}}], "calcs": [], "parameters": []}


def test_published_duckdb_source_returns_rows(api, dbfile):
    did = publish(api, dbfile)
    r = api.as_("admin").post("/api/datasource-preview", json={"workbook": wb(did), "datasource": "ds1", "limit": 2})
    assert r.status_code == 200, r.text
    j = r.json()
    assert [c["name"] for c in j["columns"]] == ["id", "region", "sales"] and len(j["rows"]) == 2 and j["truncated"] is True
    assert j["rows"][0] == [1, "East", 10.5]


def test_connector_failure_is_an_error_never_an_empty_grid(api):
    did = publish(api, None, {"kind": "postgres", "connection": {"host": "127.0.0.1", "port": 1, "database": "x", "identity": "none"}, "table": "t"})
    r = api.as_("admin").post("/api/datasource-preview", json={"workbook": wb(did), "datasource": "ds1"})
    assert r.status_code in (502, 400), r.text
    assert "rows" not in r.json() and r.json()["detail"]


def test_registered_store_source_still_works_and_unknown_is_404(api):
    r = api.as_("admin").post("/api/datasource-preview", json={"workbook": {"datasources": [], "calcs": [], "parameters": []}, "datasource": "ds_sample_sales", "limit": 3})
    assert r.status_code == 200 and len(r.json()["rows"]) == 3
    assert api.as_("admin").post("/api/datasource-preview", json={"workbook": {"datasources": []}, "datasource": "nope"}).status_code in (404, 400)


def test_a_viewer_without_connect_permission_is_refused(api, dbfile):
    did = publish(api, dbfile)
    r = api.as_("vic").post("/api/datasource-preview", json={"workbook": wb(did), "datasource": "ds1"})
    assert r.status_code in (403, 404)


def test_query_keeps_credentials_required_for_prompt_sources_and_generic_403_otherwise(api, dbfile, monkeypatch):
    from tests.metadata.conftest import pill
    from chartlane.connectors import registry
    from chartlane.connectors.fake import FakeConnector
    from chartlane.data import run
    monkeypatch.setitem(registry._FACTORIES, "pfake", lambda spec, credentials, viewer: FakeConnector(viewer=viewer))
    run.close_pools()
    pid = api.project("P")
    did = publish(api, None, {"kind": "pfake", "connection": {"credentials": "prompt", "identity": "none"}, "table": "t", "dialect": "duckdb"}, name="Prompted", pid=pid)
    sheet = {"datasource": "ds1", "columns": [pill("a", "SUM")], "rows": [], "marks": {"type": "text"}, "filters": [], "sort": []}
    r = api.as_("admin").post("/api/query", json={"workbook": wb(did), "sheet": sheet})
    assert r.status_code == 403 and r.json()["detail"].startswith("credentials_required:"), r.text
    # a source that needs a viewer identity but gets none stays the generic message
    did2 = publish(api, None, {"kind": "pfake", "connection": {"identity": "initial_sql", "initial_sql": "SELECT 1"}, "table": "t", "dialect": "duckdb"}, name="Identity", pid=pid)
    sheet2 = dict(sheet)
    r2 = api.anon().post("/api/query", json={"workbook": wb(did2), "sheet": sheet2})
    assert r2.status_code in (401, 403, 404)
    assert not r2.json().get("detail", "").startswith("credentials_required")
    run.close_pools()


def _filter(field, kind, **extra):
    return dict({"kind": kind, "field": {"field": field, "agg": "NONE", "discrete": True}, "context": True, "show": False}, **extra)


def _preview(api, book, **extra):
    r = api.as_("admin").post("/api/datasource-preview", json=dict({"workbook": book, "datasource": "ds1", "limit": 10}, **extra))
    assert r.status_code == 200, r.text
    return r.json()["rows"]


def test_preview_runs_the_engines_data_source_filters(api, dbfile):
    book = wb(publish(api, dbfile))
    entry = book["datasources"][0]
    entry["filters"] = [_filter("region", "categorical", values=["East"], exclude=False)]
    assert {row[1] for row in _preview(api, book)} == {"East"}
    entry["filters"] = [_filter("region", "categorical", values=["East"], exclude=True)]
    assert [row[1] for row in _preview(api, book)] == ["West"]
    entry["filters"] = [_filter("region", "wildcard", wildcard={"match": "starts_with", "value": "We"})]
    assert [row[1] for row in _preview(api, book)] == ["West"]
    entry["filters"] = []
    assert len(_preview(api, book)) == 3


def test_preview_applies_row_level_security_formula_filters(api, dbfile):
    book = wb(publish(api, dbfile))
    book["datasources"][0]["filters"] = [_filter("region", "formula", formula="[region] = 'East' AND USERNAME() = 'nobody'")]
    assert _preview(api, book) == []


def test_preview_honours_the_rows_limit(api, dbfile):
    did = publish(api, dbfile)
    r = api.as_("admin").post("/api/datasource-preview", json={"workbook": wb(did), "datasource": "ds1", "limit": 2})
    assert len(r.json()["rows"]) == 2 and r.json()["truncated"] is True


def test_preview_adds_row_level_calculated_fields_as_columns(api, dbfile):
    book = wb(publish(api, dbfile))
    book["calcs"] = [
        {"datasource": "ds1", "name": "Shout", "formula": "UPPER([region])"},
        {"datasource": "ds1", "name": "Region - Split 1", "formula": 'SPLIT([region], "s", 1)'},
        {"datasource": "ds1", "name": "Total", "formula": "SUM([sales])"},
        {"datasource": "other", "name": "Elsewhere", "formula": "[sales]"},
    ]
    r = api.as_("admin").post("/api/datasource-preview", json={"workbook": book, "datasource": "ds1", "limit": 10})
    assert r.status_code == 200, r.text
    out = r.json()
    names = [c["name"] for c in out["columns"]]
    assert names[-2:] == ["Shout", "Region - Split 1"] and "Total" not in names and "Elsewhere" not in names
    shout = names.index("Shout")
    assert {row[shout] for row in out["rows"]} == {"EAST", "WEST"}
    assert [c.get("calc") for c in out["columns"]][-2:] == [True, True]
