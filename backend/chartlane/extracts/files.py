# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Atomic extract refreshes and appends from uploaded tabular files."""

import io
import os
import tempfile
import time
from typing import List, Optional, Tuple

import duckdb
import pandas as pd

from chartlane.extracts.store import ExtractStore, RunRecord


__all__ = ["refresh_from_file", "append_from_file"]


_SUPPORTED_EXTENSIONS = (".csv", ".tsv", ".parquet", ".xlsx")
_SOURCE_VIEW = "_chartlane_file_rows"
Schema = List[Tuple[str, str]]


def _extension(filename: str) -> str:
    extension = os.path.splitext(str(filename))[1].lower()
    if extension not in _SUPPORTED_EXTENSIONS:
        raise ValueError(
            "unsupported file type %r; supported types: %s"
            % (extension, ", ".join(_SUPPORTED_EXTENSIONS))
        )
    return extension


def _path_literal(path: str) -> str:
    return "'" + os.fspath(path).replace("'", "''") + "'"


def _identifier(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def _remove_file(path: Optional[str]) -> None:
    if not path:
        return
    try:
        os.remove(path)
    except OSError:
        pass


def _temporary_parquet(data: bytes) -> str:
    """Materialize parquet bytes so DuckDB can read them without pyarrow."""
    handle = tempfile.NamedTemporaryFile(
        prefix="chartlane-extract-input-", suffix=".parquet", delete=False
    )
    path = handle.name
    try:
        with handle:
            handle.write(data)
    except Exception:
        _remove_file(path)
        raise
    return path


def _read_frame(data: bytes, extension: str) -> pd.DataFrame:
    if extension == ".xlsx":
        frame = pd.read_excel(
            io.BytesIO(data), sheet_name=0, engine="openpyxl"
        )
    else:
        separator = "," if extension == ".csv" else "\t"
        frame = pd.read_csv(io.BytesIO(data), sep=separator)

    # DuckDB relations require string column names. Excel in particular can
    # otherwise produce integer or other non-string header values.
    frame.columns = [str(column) for column in frame.columns]
    return frame


def _source_relation(
    connection: duckdb.DuckDBPyConnection, data: bytes, extension: str
) -> Tuple[str, Optional[str]]:
    if extension == ".parquet":
        input_path = _temporary_parquet(data)
        return "read_parquet(%s)" % _path_literal(input_path), input_path

    frame = _read_frame(data, extension)
    connection.register(_SOURCE_VIEW, frame)
    return _SOURCE_VIEW, None


def _schema(
    connection: duckdb.DuckDBPyConnection, relation: str, description: str
) -> Schema:
    rows = connection.execute(
        "DESCRIBE SELECT * FROM %s" % relation
    ).fetchall()
    if not rows:
        raise ValueError("%s has no columns" % description)
    return [(str(row[0]), str(row[1])) for row in rows]


def _name_map(schema: Schema, description: str) -> dict:
    names = {}
    duplicates = []
    for name, _type_name in schema:
        key = name.casefold()
        if key in names:
            duplicates.append(name)
        else:
            names[key] = name
    if duplicates:
        raise ValueError(
            "%s has duplicate column names ignoring case: %s"
            % (description, ", ".join(duplicates))
        )
    return names


def _append_expressions(old_schema: Schema, file_schema: Schema) -> List[str]:
    old_names = _name_map(old_schema, "existing extract")
    file_names = _name_map(file_schema, "file")

    missing = [
        name
        for name, _type_name in old_schema
        if name.casefold() not in file_names
    ]
    extra = [
        name
        for name, _type_name in file_schema
        if name.casefold() not in old_names
    ]
    if missing or extra:
        details = []
        if missing:
            details.append("missing columns: %s" % ", ".join(missing))
        if extra:
            details.append("extra columns: %s" % ", ".join(extra))
        raise ValueError(
            "file columns do not match extract columns (%s)"
            % "; ".join(details)
        )

    expressions = []
    for old_name, old_type in old_schema:
        file_name = file_names[old_name.casefold()]
        expressions.append(
            "CAST(%s AS %s) AS %s"
            % (_identifier(file_name), old_type, _identifier(old_name))
        )
    return expressions


def _copy_query(
    connection: duckdb.DuckDBPyConnection, query: str, tmp_path: str
) -> None:
    connection.execute(
        "COPY (%s) TO %s (FORMAT PARQUET)"
        % (query, _path_literal(tmp_path))
    )


def _write_refresh(
    connection: duckdb.DuckDBPyConnection, source: str, tmp_path: str
) -> int:
    # DESCRIBE also validates parquet input before any output is installed.
    _schema(connection, source, "file")
    rows = int(
        connection.execute("SELECT COUNT(*) FROM %s" % source).fetchone()[0]
    )
    _copy_query(connection, "SELECT * FROM %s" % source, tmp_path)
    return rows


def _write_append(
    connection: duckdb.DuckDBPyConnection,
    source: str,
    old_path: str,
    tmp_path: str,
) -> Tuple[int, int]:
    old_relation = "read_parquet(%s)" % _path_literal(old_path)
    old_schema = _schema(connection, old_relation, "existing extract")
    file_schema = _schema(connection, source, "file")
    expressions = _append_expressions(old_schema, file_schema)

    old_count = int(
        connection.execute(
            "SELECT COUNT(*) FROM %s" % old_relation
        ).fetchone()[0]
    )
    rows_added = int(
        connection.execute("SELECT COUNT(*) FROM %s" % source).fetchone()[0]
    )

    # Selecting in the old schema's order makes UNION ALL positional while
    # still allowing the uploaded file to use any column order or name casing.
    combined = "SELECT * FROM %s UNION ALL SELECT %s FROM %s" % (
        old_relation,
        ", ".join(expressions),
        source,
    )
    _copy_query(connection, combined, tmp_path)
    return old_count + rows_added, rows_added


def _run_file_operation(
    store: ExtractStore,
    ds_id: str,
    data: bytes,
    filename: str,
    mode: str,
) -> RunRecord:
    # Unsupported uploads are caller errors, not failed refresh runs.
    extension = _extension(filename)

    started = time.time()
    tmp_path: Optional[str] = None
    rows = 0
    rows_added = 0
    status = "success"
    error = None

    try:
        with store.lock(ds_id):
            if mode == "file_append" and not store.exists(ds_id):
                raise ValueError(
                    "cannot append from file: no existing extract"
                )

            tmp_path = os.fspath(store.tmp_path(ds_id))
            _remove_file(tmp_path)
            connection = duckdb.connect()
            input_path: Optional[str] = None
            try:
                source, input_path = _source_relation(
                    connection, data, extension
                )
                if mode == "file_refresh":
                    rows = _write_refresh(connection, source, tmp_path)
                    rows_added = rows
                else:
                    rows, rows_added = _write_append(
                        connection,
                        source,
                        os.fspath(store.path(ds_id)),
                        tmp_path,
                    )
            finally:
                try:
                    connection.close()
                finally:
                    _remove_file(input_path)

            # The only operation that changes the visible extract is the
            # atomic swap, after parsing, validation, and COPY all succeed.
            store.swap(ds_id, tmp_path)
    except Exception as exc:
        status = "failed"
        error = str(exc) or exc.__class__.__name__
        rows = 0
        rows_added = 0
    finally:
        finished = time.time()
        _remove_file(tmp_path)

    record = RunRecord(
        ds_id=ds_id,
        mode=mode,
        status=status,
        rows=rows,
        rows_added=rows_added,
        started=started,
        finished=finished,
        seconds=finished - started,
        error=error,
    )
    store.add_run(record)
    return record


def refresh_from_file(
    store: ExtractStore, ds_id: str, data: bytes, filename: str
) -> RunRecord:
    """Replace an extract with rows from a CSV, TSV, Parquet, or XLSX file."""
    return _run_file_operation(
        store, ds_id, data, filename, mode="file_refresh"
    )


def append_from_file(
    store: ExtractStore, ds_id: str, data: bytes, filename: str
) -> RunRecord:
    """Append file rows after validating the existing extract's schema."""
    return _run_file_operation(
        store, ds_id, data, filename, mode="file_append"
    )
