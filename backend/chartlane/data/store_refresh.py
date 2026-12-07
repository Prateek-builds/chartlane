# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Refresh and delete Parquet-backed datasources."""
from pathlib import Path
from typing import Any, Dict

from chartlane.data.connect import extract as _extract_connection
from chartlane.data.connect import make_engine

from .store_registry import (
    _find_record,
    _public,
    _read_registry,
    _write_registry,
)
from .store_tables import (
    drop_table,
    migrate_legacy,
    publish_table,
    scratch,
    table_exists,
    writer_lock,
)
from .store_upload import _UPLOAD_EXTENSIONS, _upload_source_path
from .store_util import _close_engine, _count_engine, _load_upload, _unlink


def ensure_demo() -> None:
    """Delegate to demo setup without importing it during module loading."""
    from .store_demo import ensure_demo as ensure

    ensure()


def _generate_demo(cursor: Any) -> int:
    """Delegate to the demo generator when demo data is refreshed."""
    from .store_demo import _generate_demo as generate

    return generate(cursor)


def _publish_demo(cursor: Any) -> int:
    """Generate and publish every demo table, returning the sales row count."""
    rows = _generate_demo(cursor)
    tables = cursor.execute(
        "SELECT table_name FROM duckdb_tables() ORDER BY table_name"
    ).fetchall()
    for row in tables:
        table = str(row[0])
        published_rows = publish_table(cursor, table)
        if table == "sample_sales":
            rows = published_rows
    return int(rows)


def refresh(id: str) -> Dict[str, Any]:
    """Re-run the stored upload, connection, or demo load."""
    migrate_legacy()
    ensure_demo()

    with writer_lock():
        records = _read_registry()
        record = _find_record(records, id)
        if record is None:
            raise KeyError(id)

        source = record.get("source") or {}
        source_type = source.get("type")
        engine = None
        table_name = None
        is_new = False
        published = False

        try:
            if source_type == "upload":
                path = _upload_source_path(source)
                filename = str(source.get("filename") or path.name)
                extension = Path(filename).suffix.lower()
                if extension not in _UPLOAD_EXTENSIONS:
                    extension = path.suffix.lower()
                if extension not in _UPLOAD_EXTENSIONS:
                    raise ValueError(
                        "unsupported upload extension: %s" % extension
                    )

                table_name = record["table"]
                is_new = not table_exists(table_name)
                with scratch() as cursor:
                    _load_upload(cursor, path, extension, table_name, interpreter=bool(source.get("interpreter")))
                    rows = publish_table(cursor, table_name)
                    published = True

            elif source_type == "demo":
                table_name = record["table"]
                is_new = not table_exists(table_name)
                with scratch() as cursor:
                    rows = _publish_demo(cursor)
                    published = True

            elif source_type == "connection":
                engine = make_engine(
                    source.get("kind"),
                    source.get("url"),
                    table=source.get("table"),
                    sql=source.get("sql"),
                )
                if record.get("kind") == "extract":
                    table_name = record["table"]
                    is_new = not table_exists(table_name)
                    with scratch() as cursor:
                        _extract_connection(engine, cursor, table_name)
                        rows = publish_table(cursor, table_name)
                        published = True
                elif record.get("kind") == "live":
                    rows = _count_engine(engine)
                else:
                    raise ValueError(
                        "unsupported datasource kind: %s" % record.get("kind")
                    )
            elif source_type == "derived":
                from .store_derive import refresh_derived

                table_name = record["table"]
                is_new = not table_exists(table_name)
                rows = refresh_derived(source, table_name)
                published = True

            else:
                raise ValueError(
                    "unsupported datasource source: %s" % source_type
                )

            record["rows"] = int(rows)
            _write_registry(records)
            return _public(record)
        except Exception:
            if published and is_new:
                try:
                    drop_table(table_name)
                except Exception:
                    pass
            raise
        finally:
            _close_engine(engine)


def delete_datasource(id: str) -> None:
    """Remove a datasource, its extract table, and any stored upload file."""
    migrate_legacy()

    with writer_lock():
        records = _read_registry()
        record = _find_record(records, id)
        if record is None:
            raise KeyError(id)

        if record.get("kind") == "extract":
            drop_table(record["table"])

        remaining = [item for item in records if item.get("id") != id]
        _write_registry(remaining)
        source = record.get("source") or {}

    if source.get("type") == "upload" and source.get("path"):
        _unlink(_upload_source_path(source))
