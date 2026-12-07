# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from pathlib import Path

import duckdb
import pytest

from chartlane.data import store
from chartlane.data.store_registry import _read_registry, _write_registry
from chartlane.data.store_tables import table_path
from chartlane.desktop.extract_pack import collect_extracts, restore_extracts


def _write_parquet(path: Path, value: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = duckdb.connect(":memory:")
    try:
        destination = str(path).replace("'", "''")
        connection.execute(
            "COPY (SELECT %d AS value) TO '%s' (FORMAT PARQUET)"
            % (value, destination)
        )
    finally:
        connection.close()


def _read_value(path: Path) -> int:
    connection = duckdb.connect(":memory:")
    try:
        source = str(path).replace("'", "''")
        row = connection.execute(
            "SELECT value FROM read_parquet('%s')" % source
        ).fetchone()
        return int(row[0])
    finally:
        connection.close()


@pytest.fixture
def chartlane_home(tmp_path, monkeypatch):
    home = tmp_path / "chartlane-home"
    monkeypatch.setenv("CHARTLANE_HOME", str(home))
    return home


def test_collect_extracts_filters_and_writes_manifest(chartlane_home, tmp_path):
    extract = {
        "id": "extract",
        "name": "Extract",
        "kind": "extract",
        "rows": 1,
        "table": "extract-table",
        "source": {"type": "file"},
    }
    missing = {
        "id": "missing",
        "name": "Missing",
        "kind": "extract",
        "rows": 0,
        "table": "missing-table",
    }
    live = {
        "id": "live",
        "name": "Live",
        "kind": "live",
        "rows": 1,
        "table": "live-table",
    }
    _write_registry([live, extract, missing])
    _write_parquet(table_path("extract-table"), 11)
    _write_parquet(table_path("live-table"), 12)

    workbook = {
        "datasources": [
            {"id": "not-registered"},
            {"id": "live"},
            {"id": "extract"},
            {"id": "missing"},
            {"id": "extract"},
        ]
    }
    result = collect_extracts(workbook, tmp_path / "pack")

    assert set(result) == {"extract.parquet", "datasources.json"}
    assert result["extract.parquet"] == str(table_path("extract-table"))
    manifest = json.loads(
        Path(result["datasources.json"]).read_text(encoding="utf-8")
    )
    assert manifest == [extract]


def test_collect_extracts_returns_empty_when_nothing_is_packable(
    chartlane_home, tmp_path
):
    _write_registry(
        [
            {
                "id": "live",
                "name": "Live",
                "kind": "live",
                "rows": 0,
                "table": "live-table",
            }
        ]
    )
    pack_dir = tmp_path / "pack"
    assert collect_extracts(
        {"datasources": [{"id": "live"}, {"id": "unknown"}]}, pack_dir
    ) == {}
    assert not pack_dir.exists()


def test_restore_extracts_overwrites_data_but_preserves_existing_records(
    chartlane_home, tmp_path, monkeypatch
):
    existing = {
        "id": "existing",
        "name": "Local name",
        "kind": "extract",
        "rows": 1,
        "table": "existing-table",
        "source": {"type": "file"},
    }
    new_record = {
        "id": "new",
        "name": "New extract",
        "kind": "extract",
        "rows": 1,
        "table": "new-table",
        "source": {"type": "file"},
    }
    missing_record = {
        "id": "absent",
        "name": "Absent",
        "kind": "extract",
        "rows": 1,
        "table": "absent-table",
    }
    _write_registry([existing])
    _write_parquet(table_path("existing-table"), 1)

    unpacked = tmp_path / "unpacked"
    unpacked.mkdir()
    _write_parquet(unpacked / "existing.parquet", 42)
    _write_parquet(unpacked / "new.parquet", 43)
    packaged_existing = dict(existing, name="Packaged name", rows=99)
    manifest = unpacked / "datasources.json"
    manifest.write_text(
        json.dumps([packaged_existing, new_record, missing_record]),
        encoding="utf-8",
    )

    reset_calls = []
    monkeypatch.setattr(store, "reset", lambda: reset_calls.append(True))
    result = restore_extracts(
        {
            "datasources.json": str(manifest),
            "existing.parquet": str(unpacked / "existing.parquet"),
            "new.parquet": str(unpacked / "new.parquet"),
        }
    )

    assert result == 2
    assert reset_calls == [True]
    assert _read_registry() == [existing, new_record]
    assert _read_value(table_path("existing-table")) == 42
    assert _read_value(table_path("new-table")) == 43
    assert not table_path("absent-table").exists()


def test_restore_extracts_skips_missing_parquet(
    chartlane_home, tmp_path, monkeypatch
):
    reset_calls = []
    monkeypatch.setattr(store, "reset", lambda: reset_calls.append(True))
    assert restore_extracts({}) == 0

    record = {
        "id": "absent",
        "name": "Absent",
        "kind": "extract",
        "rows": 0,
        "table": "absent-table",
    }
    manifest = tmp_path / "datasources.json"
    manifest.write_text(json.dumps([record]), encoding="utf-8")
    assert restore_extracts(
        {
            "datasources.json": str(manifest),
            "absent.parquet": str(tmp_path / "does-not-exist.parquet"),
        }
    ) == 0
    assert _read_registry() == []
    assert reset_calls == []
