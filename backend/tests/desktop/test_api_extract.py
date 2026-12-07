# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for desktop extract listing, creation, and bulk refresh."""

from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.data import store
from chartlane.data.store_registry import _read_registry, _write_registry
from chartlane.desktop import api_extract
from chartlane.desktop.state import set_state


@pytest.fixture
def desktop_client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    state = SimpleNamespace(home=str(tmp_path), offline=False)
    set_state(state)
    app = FastAPI()
    app.include_router(api_extract.router, prefix="/api/desktop")
    try:
        with TestClient(app) as client:
            yield client, state
    finally:
        set_state(None)


def _connection_record(record_id="live", kind="live"):
    return {
        "id": record_id,
        "name": "Warehouse",
        "kind": kind,
        "rows": 12,
        "table": "warehouse_table" if kind == "extract" else "",
        "source": {
            "type": "connection",
            "kind": "postgresql",
            "url": "postgresql://example.invalid/warehouse",
            "table": "orders",
            "sql": None,
        },
    }


def _file_record(record_id="file", source_type="upload", kind="extract"):
    return {
        "id": record_id,
        "name": record_id.title(),
        "kind": kind,
        "rows": 3,
        "table": "%s_table" % record_id,
        "source": {"type": source_type, "filename": "tiny.csv"},
    }


def test_extract_list_maps_sources_and_public_fields(desktop_client):
    client, _ = desktop_client
    connection = _connection_record()
    connection["lastRefreshed"] = "2024-05-01T10:30:00+00:00"
    upload = _file_record()
    direct_file = _file_record("direct", source_type="file")
    unknown = _file_record("demo", source_type="demo", kind="live")

    _write_registry([connection, upload, direct_file, unknown])
    response = client.get("/api/desktop/extract/list")

    assert response.status_code == 200
    payload = response.json()
    assert payload == [
        {
            "id": "live",
            "name": "Warehouse",
            "kind": "live",
            "rows": 12,
            "sourceType": "connection",
            "canRefreshOffline": False,
            "lastRefreshed": "2024-05-01T10:30:00+00:00",
        },
        {
            "id": "file",
            "name": "File",
            "kind": "extract",
            "rows": 3,
            "sourceType": "file",
            "canRefreshOffline": True,
            "lastRefreshed": None,
        },
        {
            "id": "direct",
            "name": "Direct",
            "kind": "extract",
            "rows": 3,
            "sourceType": "file",
            "canRefreshOffline": True,
            "lastRefreshed": None,
        },
        {
            "id": "demo",
            "name": "Demo",
            "kind": "live",
            "rows": 3,
            "sourceType": "unknown",
            "canRefreshOffline": False,
            "lastRefreshed": None,
        },
    ]
    # sourceType is public metadata; the raw source and connection URL are not.
    assert all("source" not in item for item in payload)
    assert "postgresql://example.invalid/warehouse" not in response.text


def test_create_extract_uses_live_connection_source(desktop_client, monkeypatch):
    client, _ = desktop_client
    original = _connection_record()
    _write_registry([original])
    calls = []

    def fake_add_connection(kind, url, table=None, sql=None, mode="live", name=None):
        calls.append((kind, url, table, sql, mode, name))
        return {"id": "extract-1", "name": name, "kind": "extract", "rows": 8}

    monkeypatch.setattr(store, "add_connection", fake_add_connection)
    response = client.post(
        "/api/desktop/extract/create",
        json={"datasourceId": "live", "name": "Local warehouse"},
    )

    assert response.status_code == 200
    assert response.json()["id"] == "extract-1"
    assert calls == [
        (
            "postgresql",
            "postgresql://example.invalid/warehouse",
            "orders",
            None,
            "extract",
            "Local warehouse",
        )
    ]
    # The route delegates registration; it must not alter the live record itself.
    assert _read_registry() == [original]


def test_create_extract_validates_source_and_offline_state(desktop_client, monkeypatch):
    client, state = desktop_client
    _write_registry([_connection_record(), _file_record()])
    called = []

    def unexpected_call(*args, **kwargs):
        called.append((args, kwargs))
        raise AssertionError("add_connection should not be called")

    monkeypatch.setattr(store, "add_connection", unexpected_call)

    missing = client.post(
        "/api/desktop/extract/create", json={"datasourceId": "missing"}
    )
    assert missing.status_code == 404

    not_connection = client.post(
        "/api/desktop/extract/create", json={"datasourceId": "file"}
    )
    assert not_connection.status_code == 400

    already_extract = _connection_record("connection-extract", kind="extract")
    _write_registry([already_extract])
    response = client.post(
        "/api/desktop/extract/create",
        json={"datasourceId": "connection-extract"},
    )
    assert response.status_code == 400

    state.offline = True
    offline = client.post(
        "/api/desktop/extract/create", json={"datasourceId": "missing"}
    )
    assert offline.status_code == 503
    assert offline.json() == {"detail": "offline"}
    assert called == []


def test_refresh_all_skips_connections_offline_and_continues_after_errors(
    desktop_client, monkeypatch
):
    client, state = desktop_client
    broken = _file_record("broken")
    live = _connection_record()
    _write_registry(
        [_file_record(), _connection_record("remote", "extract"), broken, live]
    )
    calls = []

    def fake_refresh(datasource_id):
        calls.append(datasource_id)
        if datasource_id == "broken":
            raise RuntimeError("backend details must not be exposed")
        return {"id": datasource_id}

    monkeypatch.setattr(store, "refresh", fake_refresh)
    state.offline = True
    response = client.post("/api/desktop/extract/refresh-all", json={})

    assert response.status_code == 200
    assert response.json() == {
        "results": [
            {"id": "file", "status": "ok", "message": None},
            {"id": "remote", "status": "skipped-offline", "message": "offline"},
            {
                "id": "broken",
                "status": "error",
                "message": "extract refresh failed",
            },
        ]
    }
    # File extracts remain refreshable offline; live records are not selected
    # when the request does not provide an explicit id list.
    assert calls == ["file", "broken"]
    assert "backend details" not in response.text


def test_refresh_all_explicit_ids_and_empty_selection(desktop_client, monkeypatch):
    client, state = desktop_client
    _write_registry([_file_record(), _connection_record()])
    calls = []

    def fake_refresh(datasource_id):
        calls.append(datasource_id)
        if datasource_id == "live":
            raise KeyError(datasource_id)
        return {"id": datasource_id}

    monkeypatch.setattr(store, "refresh", fake_refresh)
    state.offline = False

    response = client.post(
        "/api/desktop/extract/refresh-all",
        json={"ids": ["file", "missing", "live"]},
    )
    assert response.status_code == 200
    assert response.json() == {
        "results": [
            {"id": "file", "status": "ok", "message": None},
            {
                "id": "missing",
                "status": "error",
                "message": "datasource not found",
            },
            {
                "id": "live",
                "status": "error",
                "message": "datasource not found",
            },
        ]
    }
    assert calls == ["file", "live"]

    calls[:] = []
    empty = client.post("/api/desktop/extract/refresh-all", json={"ids": []})
    assert empty.status_code == 200
    assert empty.json() == {"results": []}
    assert calls == []
