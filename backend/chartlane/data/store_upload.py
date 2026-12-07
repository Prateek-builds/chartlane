# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Uploaded-file datasources backed by Parquet tables."""
from pathlib import Path
from typing import Any, Dict, Optional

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
from .store_util import (
    _load_upload,
    _unlink,
    _write_upload_file,
    home,
)


_UPLOAD_EXTENSIONS = {
    ".csv",
    ".tsv",
    ".txt",
    ".parquet",
    ".json",
    ".ndjson",
    ".xlsx",
}


def add_upload(
    filename: str, data: bytes, name: Optional[str] = None, interpreter: bool = False
) -> Dict[str, Any]:
    """Load an uploaded file into a Parquet table and register it."""
    filename_text = str(filename)
    extension = Path(filename_text).suffix.lower()
    if extension not in _UPLOAD_EXTENSIONS:
        raise ValueError(
            "unsupported upload extension: %s" % (extension or "<none>")
        )

    default_name = Path(filename_text).stem or "Data"
    display_name = (
        str(name)
        if name is not None and str(name).strip()
        else default_name
    )

    migrate_legacy()
    with writer_lock():
        records = _read_registry()
        datasource_id, table_name = _free_identity(display_name, records)
        is_new = not table_exists(table_name)
        upload_path = None
        published = False

        try:
            upload_path = _write_upload_file(data, extension)
            with scratch() as cursor:
                _load_upload(cursor, upload_path, extension, table_name, interpreter=bool(interpreter))
                rows = publish_table(cursor, table_name)
                published = True

            record = {
                "id": datasource_id,
                "name": display_name,
                "kind": "extract",
                "table": table_name,
                "rows": rows,
                "source": {
                    "type": "upload",
                    "filename": filename_text,
                    "path": str(upload_path.resolve()),
                    **({"interpreter": True} if interpreter else {}),
                },
            }
            records.append(record)
            _write_registry(records)
            return _public(record)
        except Exception:
            if upload_path is not None:
                _unlink(upload_path)
            if published and is_new:
                try:
                    drop_table(table_name)
                except Exception:
                    pass
            raise


def _upload_source_path(source: Dict[str, Any]) -> Path:
    value = source.get("path")
    if not value:
        raise ValueError("upload source has no stored file path")
    path = Path(str(value)).expanduser()
    if not path.is_absolute():
        path = home() / path
    return path
