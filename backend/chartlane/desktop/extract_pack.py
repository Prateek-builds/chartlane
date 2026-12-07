# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pack and restore parquet extracts belonging to a workbook."""

import json
import shutil
from pathlib import Path
from typing import Dict

from chartlane.data import store
from chartlane.data.store_registry import _read_registry, _write_registry
from chartlane.data.store_tables import table_path


def collect_extracts(workbook: dict, tmp_dir: str) -> Dict[str, str]:
    """Return extract files and a registry manifest for a workbook."""
    if not isinstance(workbook, dict):
        return {}
    sources = workbook.get("datasources")
    if not isinstance(sources, list) or not sources:
        return {}

    records_by_id = {}
    for record in _read_registry():
        if isinstance(record, dict) and record.get("id") is not None:
            records_by_id.setdefault(record["id"], record)

    extracts = {}
    packed_records = []
    seen = set()
    for source in sources:
        if not isinstance(source, dict):
            continue
        datasource_id = source.get("id")
        if datasource_id is None or datasource_id in seen:
            continue
        record = records_by_id.get(datasource_id)
        if record is None or record.get("kind") != "extract":
            continue
        table = record.get("table")
        if table is None:
            continue
        parquet_path = table_path(table)
        if not parquet_path.is_file():
            continue

        seen.add(datasource_id)
        extracts["%s.parquet" % datasource_id] = str(parquet_path)
        packed_records.append(record)

    if not packed_records:
        return {}

    destination_dir = Path(tmp_dir)
    destination_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = destination_dir / "datasources.json"
    with manifest_path.open("w", encoding="utf-8") as handle:
        json.dump(packed_records, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    extracts["datasources.json"] = str(manifest_path)
    return extracts


def restore_extracts(extracts: Dict[str, str]) -> int:
    """Restore packaged parquet files and add previously unknown records."""
    if not extracts:
        return 0
    manifest_value = extracts.get("datasources.json")
    if not manifest_value:
        return 0
    manifest_path = Path(manifest_value)
    if not manifest_path.is_file():
        return 0

    with manifest_path.open("r", encoding="utf-8") as handle:
        records = json.load(handle)
    if not isinstance(records, list):
        raise ValueError("extract manifest must contain a list of records")

    registry = _read_registry()
    known_ids = {
        record.get("id")
        for record in registry
        if isinstance(record, dict)
    }
    processed = set()
    restored = 0
    registry_changed = False

    for record in records:
        if not isinstance(record, dict):
            continue
        datasource_id = record.get("id")
        table = record.get("table")
        if (
            datasource_id is None
            or table is None
            or datasource_id in processed
        ):
            continue

        source_value = extracts.get("%s.parquet" % datasource_id)
        if not source_value:
            continue
        source_path = Path(source_value)
        if not source_path.is_file():
            continue

        processed.add(datasource_id)
        destination_path = table_path(table)
        destination_path.parent.mkdir(parents=True, exist_ok=True)
        if source_path.resolve() != destination_path.resolve():
            shutil.copyfile(str(source_path), str(destination_path))

        if datasource_id not in known_ids:
            registry.append(record)
            known_ids.add(datasource_id)
            registry_changed = True
        restored += 1

    if registry_changed:
        _write_registry(registry)
    if restored:
        store.reset()
    return restored
