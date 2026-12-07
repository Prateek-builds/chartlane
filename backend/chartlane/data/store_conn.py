# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Register live connections and Parquet-backed connection extracts."""
from typing import Any, Dict, Optional

from chartlane.data.connect import extract as _extract_connection
from chartlane.data.connect import make_engine

from .store_ids import _free_identity
from .store_registry import _public, _read_registry, _write_registry
from .store_tables import (
    drop_table,
    migrate_legacy,
    publish_table,
    scratch,
    table_exists,
    writer_lock,
)
from .store_util import _close_engine, _count_engine, _new_identity


def add_connection(
    kind: str,
    url: str,
    table: Optional[str] = None,
    sql: Optional[str] = None,
    mode: str = "live",
    name: Optional[str] = None,
) -> Dict[str, Any]:
    """Register a live connection or copy its relation into an extract."""
    mode_value = str(mode).strip().lower()
    if mode_value not in ("live", "extract"):
        raise ValueError("mode must be 'live' or 'extract'")

    if name is not None and str(name).strip():
        display_name = str(name)
    elif table is not None and str(table).strip():
        display_name = str(table)
    else:
        display_name = "%s Connection" % str(kind).strip().capitalize()

    source = {
        "type": "connection",
        "kind": str(kind),
        "url": str(url),
        "table": str(table) if table is not None else None,
        "sql": str(sql) if sql is not None else None,
        "mode": mode_value,
    }
    engine = make_engine(kind, url, table=table, sql=sql)
    try:
        if mode_value == "live":
            rows = _count_engine(engine)
            with writer_lock():
                migrate_legacy()
                records = _read_registry()
                datasource_id, _ = _new_identity(display_name, records)
                record = {
                    "id": datasource_id,
                    "name": display_name,
                    "kind": "live",
                    "table": source["table"] or "",
                    "rows": rows,
                    "source": source,
                }
                records.append(record)
                _write_registry(records)
                return _public(record)

        with writer_lock():
            migrate_legacy()
            records = _read_registry()
            datasource_id, table_name = _free_identity(display_name, records)
            is_new_table = not table_exists(table_name)

            with scratch() as cursor:
                _extract_connection(engine, cursor, table_name)
                rows = publish_table(cursor, table_name)

            record = {
                "id": datasource_id,
                "name": display_name,
                "kind": "extract",
                "table": table_name,
                "rows": rows,
                "source": source,
            }
            records.append(record)
            try:
                _write_registry(records)
            except Exception:
                if is_new_table:
                    try:
                        drop_table(table_name)
                    except Exception:
                        pass
                raise
            return _public(record)
    finally:
        _close_engine(engine)
