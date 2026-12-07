# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for packaged workbook saving."""

import json
from pathlib import Path

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.desktop import api_pack, extract_pack
from chartlane.desktop.files import open_workbook
from chartlane.desktop.state import get_state, set_state


@pytest.fixture
def client(tmp_path, monkeypatch):
    home = tmp_path / "home"
    monkeypatch.setenv("CHARTLANE_HOME", str(home))
    set_state(None)

    app = FastAPI()
    app.include_router(api_pack.router, prefix="/api/desktop")
    test_client = TestClient(app)
    try:
        yield test_client
    finally:
        test_client.close()
        set_state(None)


def _install_registry(monkeypatch, tmp_path, records):
    """Point extract collection at an isolated registry and parquet directory."""
    parquet_root = tmp_path / "tables"
    monkeypatch.setattr(
        extract_pack, "_read_registry", lambda: list(records)
    )
    monkeypatch.setattr(
        extract_pack,
        "table_path",
        lambda table: parquet_root / ("%s.parquet" % table),
    )
    return parquet_root


def _write_parquet(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    destination = path.as_posix().replace("'", "''")
    connection = duckdb.connect()
    try:
        connection.execute(
            "COPY ("
            "SELECT 1 AS id, 'alpha' AS category "
            "UNION ALL "
            "SELECT 2 AS id, 'beta' AS category"
            ") TO '%s' (FORMAT PARQUET)" % destination
        )
    finally:
        connection.close()


def test_save_packaged_workbook_embeds_extracts_and_adds_recent(
    client, tmp_path, monkeypatch
):
    extract_record = {
        "id": "ds-extract",
        "name": "Sales extract",
        "kind": "extract",
        "rows": 2,
        "table": "sales_extract",
        "source": {"type": "upload", "name": "sales.csv"},
    }
    live_record = {
        "id": "ds-live",
        "name": "Live connection",
        "kind": "live",
        "rows": 0,
        "table": "live_table",
        "source": {"type": "connection"},
    }
    parquet_root = _install_registry(
        monkeypatch, tmp_path, [extract_record, live_record]
    )
    parquet_path = parquet_root / "sales_extract.parquet"
    _write_parquet(parquet_path)

    workbook = {
        "name": "Packaged sales",
        "datasources": [
            {"id": "ds-extract", "name": "Sales extract"},
            {"id": "ds-live", "name": "Live connection"},
            {"id": "ds-unknown", "name": "Missing source"},
        ],
    }
    target = tmp_path / "output" / "sales.chartlanex"

    response = client.post(
        "/api/desktop/workbook/save-packaged",
        json={"path": str(target), "workbook": workbook},
    )

    assert response.status_code == 200, response.text
    payload = response.json()
    expected_path = str(target.resolve())
    assert payload["path"] == expected_path
    assert payload["extractCount"] == 1
    assert payload["bytes"] == target.stat().st_size
    assert payload["bytes"] > 0

    opened = open_workbook(
        expected_path, extract_dir=str(tmp_path / "unpacked")
    )
    assert opened.kind == "chartlanex"
    assert opened.workbook == workbook
    assert set(opened.extracts) == {
        "ds-extract.parquet",
        "datasources.json",
    }
    restored_parquet = Path(opened.extracts["ds-extract.parquet"])
    assert restored_parquet.read_bytes() == parquet_path.read_bytes()

    manifest_path = Path(opened.extracts["datasources.json"])
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest == [extract_record]

    recents = get_state().recents.list()
    assert [item["path"] for item in recents] == [expected_path]
    assert recents[0]["kind"] == "chartlanex"


def test_save_packaged_workbook_without_extracts(client, tmp_path):
    target = tmp_path / "empty.chartlanex"
    workbook = {"name": "No extracts", "datasources": []}

    response = client.post(
        "/api/desktop/workbook/save-packaged",
        json={"path": str(target), "workbook": workbook},
    )

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["extractCount"] == 0
    assert payload["bytes"] == target.stat().st_size

    opened = open_workbook(
        payload["path"], extract_dir=str(tmp_path / "empty-unpacked")
    )
    assert opened.workbook == workbook
    assert opened.extracts == {}


@pytest.mark.parametrize("filename", ["workbook.chartlane", "workbook.zip"])
def test_save_packaged_rejects_non_chartlanex_paths(
    client, tmp_path, filename
):
    target = tmp_path / filename
    response = client.post(
        "/api/desktop/workbook/save-packaged",
        json={"path": str(target), "workbook": {"datasources": []}},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == "workbook path must end in .chartlanex"
    assert not target.exists()
    assert get_state().recents.list() == []
