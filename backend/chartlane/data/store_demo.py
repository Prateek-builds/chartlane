# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Demo datasource generation for the Parquet-backed data store."""

import importlib.util
import os
from pathlib import Path
from typing import Any

from .store_registry import _find_record, _read_registry, _write_registry
from .store_tables import (
    drop_table,
    list_tables,
    migrate_legacy,
    publish_table,
    scratch,
    writer_lock,
)
from .store_util import _DEMO_ID, _count_table


def _generate_demo(cursor: Any) -> int:
    demo_path = (
        Path(__file__).resolve().parents[3] / "demo" / "generate.py"
    )
    spec = importlib.util.spec_from_file_location(
        "_chartlane_demo_generate", str(demo_path)
    )
    if spec is None or spec.loader is None:
        raise ImportError("cannot load demo generator: %s" % demo_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    n_orders = int(os.environ.get("CHARTLANE_DEMO_ROWS", 50000))
    module.generate(cursor, n_orders=n_orders)
    return _count_table(cursor, "sample_sales")


def ensure_demo() -> None:
    """Create the Sample Sales datasource once per ChartLane home."""
    if _find_record(_read_registry(), _DEMO_ID) is not None:
        return

    with writer_lock():
        migrate_legacy()
        records = _read_registry()
        if _find_record(records, _DEMO_ID) is not None:
            return

        existing_tables = list_tables()
        with scratch() as cursor:
            rows = _generate_demo(cursor)
            tables = [
                str(row[0])
                for row in cursor.execute(
                    "SELECT table_name FROM duckdb_tables()"
                ).fetchall()
            ]
            for table in tables:
                publish_table(cursor, table)

        records.append(
            {
                "id": _DEMO_ID,
                "name": "Sample Sales",
                "kind": "extract",
                "table": "sample_sales",
                "rows": rows,
                "source": {"type": "demo"},
            }
        )
        try:
            _write_registry(records)
        except Exception:
            for table in tables:
                if table.lower() not in existing_tables:
                    try:
                        drop_table(table)
                    except Exception:
                        pass
            raise
