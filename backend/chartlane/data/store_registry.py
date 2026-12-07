# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Datasource registry file location and I/O."""
import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional


def home() -> Path:
    """Return the ChartLane home directory, creating it when first needed."""
    path = Path(os.environ.get("CHARTLANE_HOME", "~/.chartlane")).expanduser()
    path.mkdir(parents=True, exist_ok=True)
    return path


def _registry_path() -> Path:
    return home() / "datasources.json"


def _read_registry() -> List[Dict[str, Any]]:
    path = _registry_path()
    if not path.exists():
        return []
    try:
        with path.open("r", encoding="utf-8") as handle:
            records = json.load(handle)
    except json.JSONDecodeError as exc:
        raise ValueError("invalid datasource registry: %s" % path) from exc
    if not isinstance(records, list) or not all(
        isinstance(record, dict) for record in records
    ):
        raise ValueError("datasource registry must contain a list of records")
    return records


def _write_registry(records: List[Dict[str, Any]]) -> None:
    path = _registry_path()
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=".datasources-", suffix=".json", dir=str(path.parent)
    )
    temporary_path = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(records, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_name, path)
    except Exception:
        _unlink(temporary_path)
        raise


def _find_record(
    records: List[Dict[str, Any]], datasource_id: str
) -> Optional[Dict[str, Any]]:
    for record in records:
        if record.get("id") == datasource_id:
            return record
    return None


def _public(record: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": record["id"],
        "name": record["name"],
        "kind": record["kind"],
        "rows": int(record["rows"]),
    }


def _unlink(path: Path) -> None:
    try:
        path.unlink()
    except OSError:
        pass
