# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Full and incremental extract refreshes backed by DuckDB and Parquet."""

import os
import time
from typing import Optional, Tuple

import duckdb
import pandas as pd
from sqlglot import exp

# Register the built-in DuckDB connector for standalone extract users. Other
# connector kinds are already instantiated by the caller.
from chartlane.connectors import duckdb_conn as _duckdb_conn  # noqa: F401
from chartlane.connectors.base import Connector, QueryResult
from chartlane.connectors.customsql import substitute_parameters
from chartlane.extracts.store import ExtractStore, RunRecord


__all__ = ["refresh_extract"]


_ROWS_VIEW = "_chartlane_extract_rows"
_TYPE_MAP = {
    "integer": "BIGINT",
    "int": "BIGINT",
    "bigint": "BIGINT",
    "int64": "BIGINT",
    "real": "DOUBLE",
    "float": "DOUBLE",
    "double": "DOUBLE",
    "string": "VARCHAR",
    "text": "VARCHAR",
    "varchar": "VARCHAR",
    "date": "DATE",
    "datetime": "TIMESTAMP",
    "timestamp": "TIMESTAMP",
    "boolean": "BOOLEAN",
    "bool": "BOOLEAN",
}


def _identifier(name: str, dialect: str) -> str:
    return exp.Identifier(this=name, quoted=True).sql(dialect=dialect)


def _path_literal(path: str) -> str:
    return "'" + os.fspath(path).replace("'", "''") + "'"


def _remove_file(path: Optional[str]) -> None:
    if not path:
        return
    try:
        os.remove(path)
    except OSError:
        pass


def _register_result(
    connection: duckdb.DuckDBPyConnection, result: QueryResult
) -> None:
    frame = pd.DataFrame(result.rows, columns=result.columns)
    connection.register(_ROWS_VIEW, frame)


def _full_select(result: QueryResult) -> str:
    expressions = []
    result_types = list(result.types or ())
    for index, column in enumerate(result.columns):
        identifier = _identifier(column, "duckdb")
        type_name = result_types[index] if index < len(result_types) else None
        target_type = _TYPE_MAP.get(str(type_name).lower()) if type_name else None
        if target_type:
            expressions.append(
                "CAST(%s AS %s) AS %s" % (identifier, target_type, identifier)
            )
        else:
            expressions.append(identifier)
    if not expressions:
        raise ValueError("extract query returned no columns")
    return "SELECT %s FROM %s" % (", ".join(expressions), _ROWS_VIEW)


def _full_refresh(connector: Connector, sql: str, tmp_path: str) -> int:
    result = connector.execute(sql)
    connection = duckdb.connect()
    try:
        _register_result(connection, result)
        connection.execute(
            "COPY (%s) TO %s (FORMAT PARQUET)"
            % (_full_select(result), _path_literal(tmp_path))
        )
    finally:
        connection.close()
    return len(result.rows)


def _incremental_refresh(
    store: ExtractStore,
    ds_id: str,
    connector: Connector,
    sql: str,
    key: str,
    dialect: Optional[str],
    tmp_path: str,
) -> Tuple[int, int]:
    old_path = os.fspath(store.path(ds_id))
    old_relation = "read_parquet(%s)" % _path_literal(old_path)
    target_dialect = dialect or getattr(connector, "dialect", None) or "duckdb"
    connection = duckdb.connect()
    try:
        old_count, maximum = connection.execute(
            "SELECT COUNT(*), MAX(%s) FROM %s"
            % (_identifier(key, "duckdb"), old_relation)
        ).fetchone()

        literal = substitute_parameters(
            "<Parameters.extract_key>", {"extract_key": maximum}, target_dialect
        )
        incremental_sql = "SELECT * FROM (%s) AS s WHERE %s > %s" % (
            sql,
            _identifier(key, target_dialect),
            literal,
        )
        result = connector.execute(incremental_sql)

        schema = connection.execute(
            "DESCRIBE SELECT * FROM %s" % old_relation
        ).fetchall()
        if len(schema) != len(result.columns):
            raise ValueError(
                "incremental query returned a different number of columns"
            )

        _register_result(connection, result)
        expressions = []
        for column, schema_row in zip(result.columns, schema):
            expressions.append(
                "CAST(%s AS %s) AS %s"
                % (
                    _identifier(column, "duckdb"),
                    str(schema_row[1]),
                    _identifier(str(schema_row[0]), "duckdb"),
                )
            )
        if not expressions:
            raise ValueError("extract query returned no columns")

        new_rows = "SELECT %s FROM %s" % (", ".join(expressions), _ROWS_VIEW)
        combined = "SELECT * FROM %s UNION ALL %s" % (old_relation, new_rows)
        connection.execute(
            "COPY (%s) TO %s (FORMAT PARQUET)"
            % (combined, _path_literal(tmp_path))
        )
    finally:
        connection.close()

    rows_added = len(result.rows)
    return int(old_count) + rows_added, rows_added


def refresh_extract(
    store: ExtractStore,
    ds_id: str,
    connector: Connector,
    sql: str,
    mode: str = "full",
    key: Optional[str] = None,
    dialect: Optional[str] = None,
) -> RunRecord:
    """Refresh an extract, record the run, and never corrupt an older extract."""
    started = time.time()
    tmp_path: Optional[str] = None
    rows = 0
    rows_added = 0
    status = "success"
    error = None

    try:
        if mode not in ("full", "incremental"):
            raise ValueError("unsupported extract refresh mode: %s" % mode)
        if mode == "incremental" and (
            not isinstance(key, str) or not key.strip()
        ):
            raise ValueError("incremental refresh requires a key column")

        with store.lock(ds_id):
            tmp_path = os.fspath(store.tmp_path(ds_id))
            parent = os.path.dirname(tmp_path)
            if parent:
                os.makedirs(parent, exist_ok=True)
            _remove_file(tmp_path)

            if mode == "full" or not store.exists(ds_id):
                rows = _full_refresh(connector, sql, tmp_path)
                rows_added = rows
            else:
                rows, rows_added = _incremental_refresh(
                    store, ds_id, connector, sql, key, dialect, tmp_path
                )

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
