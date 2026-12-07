# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Datasource registry and read engines for ChartLane."""
import copy
import os
import threading
from pathlib import Path
from typing import Any, Dict, List

from chartlane.data.connect import extract as _extract_connection
from chartlane.data.connect import make_engine
from chartlane.data.engine import DuckDBEngine, Engine

from . import store_tables
from .store_conn import add_connection
from .store_derive import add_derived, preview_query, relation_of
from .store_demo import _generate_demo, ensure_demo
from .store_refresh import delete_datasource, refresh
from .store_registry import (
    _find_record,
    _public,
    _read_registry,
    _registry_path,
    _write_registry,
)
from .store_tables import reader_engine
from .store_upload import _UPLOAD_EXTENSIONS, _upload_source_path, add_upload
from .store_util import (
    _DEMO_ID,
    _close_cursor,
    _close_engine,
    _count_engine,
    _count_table,
    _existing_tables,
    _load_upload,
    _new_identity,
    _quote_identifier,
    _slug,
    _sql_literal,
    _unlink,
    _write_upload_file,
)


_LOCK = threading.RLock()


def home() -> Path:
    """Return the ChartLane home directory, creating it when first needed."""
    path = Path(os.environ.get("CHARTLANE_HOME", "~/.chartlane")).expanduser()
    path.mkdir(parents=True, exist_ok=True)
    return path


def reset() -> None:
    """Clear cached DuckDB readers without deleting user data."""
    store_tables.reset_readers()


def list_datasources() -> List[Dict[str, Any]]:
    ensure_demo()
    with _LOCK:
        return [_public(record) for record in _read_registry()]


def get_datasource(id: str) -> Dict[str, Any]:
    ensure_demo()
    with _LOCK:
        record = _find_record(_read_registry(), id)
        if record is None:
            raise KeyError(id)
        return copy.deepcopy(record)


def get_engine(datasource_id: str) -> Engine:
    ensure_demo()
    with _LOCK:
        record = _find_record(_read_registry(), datasource_id)
        if record is None:
            raise KeyError(datasource_id)

        if record.get("kind") == "extract":
            return reader_engine(record["table"])

        if record.get("kind") != "live":
            raise ValueError(
                "unsupported datasource kind: %s" % record.get("kind")
            )
        source = copy.deepcopy(record.get("source") or {})

    if source.get("type") != "connection":
        raise ValueError("live datasource has no connection source")
    return make_engine(
        source.get("kind"),
        source.get("url"),
        table=source.get("table"),
        sql=source.get("sql"),
    )
