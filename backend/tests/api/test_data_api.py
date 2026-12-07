# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Integration tests for the datasource API router."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.api.data import router
from chartlane.data import store


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    store.reset()

    app = FastAPI()
    app.include_router(router)
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        store.reset()


def test_health_and_list_datasources(client):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"ok": True}

    response = client.get("/api/datasources")
    assert response.status_code == 200
    datasources = response.json()
    assert isinstance(datasources, list)
    assert datasources

    sample = next(
        (
            datasource
            for datasource in datasources
            if datasource["id"] == "ds_sample_sales"
        ),
        None,
    )
    assert sample is not None
    assert sample["name"] == "Sample Sales"
    assert sample["kind"] == "extract"
    assert isinstance(sample["rows"], int)
    assert sample["rows"] > 0
    for datasource in datasources:
        assert set(datasource) == {"id", "name", "kind", "rows"}


def test_upload_fields_refresh_and_delete(client):
    csv_data = (
        b"Region,Sales,Quantity\n"
        b"East,10.5,2\n"
        b"West,20.0,3\n"
    )
    response = client.post(
        "/api/datasources/upload",
        files={"file": ("regional.csv", csv_data, "text/csv")},
        data={"name": "Regional Sales"},
    )
    assert response.status_code == 200
    datasource = response.json()
    assert set(datasource) == {"id", "name", "kind", "rows"}
    assert datasource["name"] == "Regional Sales"
    assert datasource["kind"] == "extract"
    assert datasource["rows"] == 2

    datasource_id = datasource["id"]
    fields_response = client.get(
        "/api/datasources/%s/fields" % datasource_id
    )
    assert fields_response.status_code == 200
    fields = fields_response.json()
    assert {field["name"] for field in fields} == {
        "Region",
        "Sales",
        "Quantity",
    }
    for field in fields:
        assert set(field) == {"name", "type", "role", "geo"}

    by_name = {field["name"]: field for field in fields}
    assert by_name["Region"]["type"] == "string"
    assert by_name["Region"]["role"] == "dimension"
    assert by_name["Region"]["geo"] is None
    assert by_name["Sales"]["type"] == "real"
    assert by_name["Sales"]["role"] == "measure"
    assert by_name["Quantity"]["type"] == "integer"
    assert by_name["Quantity"]["role"] == "measure"

    refreshed_response = client.post(
        "/api/datasources/%s/refresh" % datasource_id
    )
    assert refreshed_response.status_code == 200
    assert refreshed_response.json() == datasource

    deleted_response = client.delete(
        "/api/datasources/%s" % datasource_id
    )
    assert deleted_response.status_code == 200
    assert deleted_response.json() == {"ok": True}

    missing_fields = client.get(
        "/api/datasources/%s/fields" % datasource_id
    )
    assert missing_fields.status_code == 404

    remaining = client.get("/api/datasources").json()
    assert datasource_id not in {item["id"] for item in remaining}


def test_connect_errors_return_bad_request(client):
    invalid_mode = client.post(
        "/api/datasources/connect",
        json={
            "kind": "duckdb",
            "url": ":memory:",
            "table": "sales",
            "mode": "not-a-mode",
        },
    )
    assert invalid_mode.status_code == 400
    assert "detail" in invalid_mode.json()
    assert "mode" in invalid_mode.json()["detail"]

    invalid_kind = client.post(
        "/api/datasources/connect",
        json={
            "kind": "not-a-supported-database",
            "url": "not-a-url",
            "table": "sales",
        },
    )
    assert invalid_kind.status_code == 400
    assert invalid_kind.json()["detail"]


def test_unknown_datasource_ids_return_not_found(client):
    datasource_id = "ds_does_not_exist"
    responses = [
        client.post("/api/datasources/%s/refresh" % datasource_id),
        client.get("/api/datasources/%s/fields" % datasource_id),
        client.delete("/api/datasources/%s" % datasource_id),
    ]
    for response in responses:
        assert response.status_code == 404
        assert "detail" in response.json()


def test_datasource_preview_returns_the_first_rows(client):
    sources = client.get("/api/datasources").json()
    assert sources
    r = client.get("/api/datasources/%s/preview?limit=5" % sources[0]["id"])
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["columns"] and len(j["rows"]) == 5 and j["truncated"] is True
    assert all(set(col) == {"name", "type"} for col in j["columns"])
    assert client.get("/api/datasources/nope/preview").status_code == 404


QUERY_ATTACKS = [
    "SELECT * FROM read_csv('/etc/passwd')",
    "SELECT read_text('/etc/passwd')",
    "SELECT getenv('CHARTLANE_SECRET')",
    "SELECT * FROM duckdb_tables()",
    "SELECT * FROM some_other_sources_table",
]


def test_a_query_over_a_stored_source_previews_and_saves(client):
    relation = client.get("/api/datasources/ds_sample_sales/relation").json()["relation"]
    sql = "SELECT Region, SUM(Sales) AS total FROM %s GROUP BY Region" % relation
    preview = client.post("/api/datasources/ds_sample_sales/query/preview", json={"sql": sql})
    assert preview.status_code == 200 and [c["name"] for c in preview.json()["columns"]] == ["Region", "total"]
    made = client.post("/api/datasources/ds_sample_sales/query", json={"sql": sql, "name": "By region"})
    assert made.status_code == 200 and made.json()["name"] == "By region"


@pytest.mark.parametrize("sql", QUERY_ATTACKS)
def test_queries_that_read_files_secrets_or_other_sources_are_refused_with_400(client, sql):
    before = len(client.get("/api/datasources").json())
    for path in ("/query/preview", "/query"):
        response = client.post("/api/datasources/ds_sample_sales" + path, json={"sql": sql, "name": "x"})
        assert response.status_code == 400
        assert "do-not-leak" not in response.text and "root:" not in response.text
    assert len(client.get("/api/datasources").json()) == before


def test_a_viewer_cannot_preview_or_read_the_relation(client, monkeypatch):
    from types import SimpleNamespace

    from fastapi import HTTPException

    from chartlane.api import server_guard
    from chartlane.api.data import get_caller
    from chartlane.api.server_guard import Caller

    viewer = SimpleNamespace(principal=SimpleNamespace(site_role="Viewer"), site=SimpleNamespace(id=1), user=SimpleNamespace(id=2))
    client.app.dependency_overrides[get_caller] = lambda: Caller(cur=viewer, viewer=None, db=None)

    def refuse(caller, item_type, item_id, message):
        raise HTTPException(403, message)

    monkeypatch.setattr(server_guard, "deny", refuse)
    try:
        assert client.get("/api/datasources/ds_sample_sales/relation").status_code == 403
        denied = client.post("/api/datasources/ds_sample_sales/query/preview", json={"sql": "SELECT 1"})
        assert denied.status_code == 403
        assert client.post("/api/datasources/ds_sample_sales/query", json={"sql": "SELECT 1", "name": "x"}).status_code == 403
    finally:
        client.app.dependency_overrides.clear()
