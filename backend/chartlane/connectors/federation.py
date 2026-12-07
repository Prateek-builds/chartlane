# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Execute logical-table previews locally or push them down to one database."""

import datetime as dt
import fnmatch
import os
import time
from decimal import Decimal
from types import SimpleNamespace
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Set

import duckdb

from chartlane.connectors.connect_common import ConnectionIn, json_safe, relation_for
from chartlane.connectors.model_sql import (
    logical_table_sql,
    relationship_preview_sql,
    validate_model_sql,
)
from chartlane.connectors.types import map_type


OpenConnector = Callable[[ConnectionIn], Any]
ColumnsOf = Callable[[Mapping[str, Any]], Iterable[Any]]
ExpandWildcard = Callable[[str, Optional[str]], List[str]]


def _quote(identifier: str) -> str:
    return '"%s"' % str(identifier).replace('"', '""')


def _logical(model: Mapping[str, Any], logical_id: str) -> Mapping[str, Any]:
    for logical in model.get("logical") or []:
        if logical.get("id") == logical_id:
            return logical
    raise ValueError("unknown logical table: %s" % logical_id)


def _wildcard_expander(model: Mapping[str, Any]) -> ExpandWildcard:
    def expand(pattern: str, folder: Optional[str]) -> List[str]:
        matches: List[str] = []
        for table in model.get("tables") or []:
            names = {
                str(table.get("id") or ""),
                str(table.get("name") or ""),
                str(table.get("table") or ""),
            }
            if not any(fnmatch.fnmatchcase(name, pattern) for name in names):
                continue
            if folder is not None:
                table_folder = table.get("folder")
                if table_folder is None:
                    reference = str(table.get("table") or "")
                    table_folder = reference.rsplit(".", 1)[0] if "." in reference else ""
                if str(table_folder) != folder:
                    continue
            matches.append(table["id"])
        return matches

    return expand


def _used_tables(
    model: Mapping[str, Any],
    logical_id: Optional[str],
    relationship_index: Optional[int],
    expand: ExpandWildcard,
) -> List[Mapping[str, Any]]:
    ids: List[str] = []

    def add(identifier: str) -> None:
        if identifier not in ids:
            ids.append(identifier)

    def add_logical(identifier: str) -> None:
        physical = _logical(model, identifier)["physical"]
        add(physical["root"])
        for join in physical.get("joins") or []:
            add(join["left"])
            add(join["right"])
        for union in physical.get("unions") or []:
            if union.get("tables") is not None:
                members = union["tables"]
            else:
                wildcard = union["wildcard"]
                members = expand(wildcard["pattern"], wildcard.get("folder"))
            for member in members:
                add(member)

    if relationship_index is not None:
        if isinstance(relationship_index, bool) or not isinstance(relationship_index, int):
            raise ValueError("relationship index must be an integer")
        relationships = model.get("relationships") or []
        if relationship_index < 0 or relationship_index >= len(relationships):
            raise ValueError("relationship index is out of range")
        relationship = relationships[relationship_index]
        add_logical(relationship["from"])
        add_logical(relationship["to"])
    else:
        if not logical_id:
            raise ValueError("logical table id is required")
        add_logical(logical_id)

    table_map = {table["id"]: table for table in model.get("tables") or []}
    return [table_map[identifier] for identifier in ids]


def _connection_key(table: Mapping[str, Any], connections: Mapping[str, Any]) -> str:
    key = table.get("connection")
    if not key:
        if "c1" in connections:
            key = "c1"
        elif len(connections) == 1:
            key = next(iter(connections))
        else:
            raise ValueError(
                "physical table %s needs a connection" % table.get("id", "")
            )
    if not isinstance(key, str) or key not in connections:
        raise ValueError("unknown connection: %s" % key)
    return key


def _dialect(connector: Any, connection: Any) -> str:
    dialect = getattr(connector, "dialect", None)
    if dialect:
        return str(dialect)
    if isinstance(connection, dict):
        return str(connection.get("kind") or "duckdb")
    return str(getattr(connection, "kind", None) or "duckdb")


def _relation(table: Mapping[str, Any], dialect: str) -> str:
    return relation_for(
        dialect,
        table.get("table") or "",
        table.get("custom_sql") or "",
        table.get("parameters") or {},
    )


def _final_sql(
    model: Mapping[str, Any],
    logical_id: Optional[str],
    relationship_index: Optional[int],
    columns_of: ColumnsOf,
    dialect: str,
    limit: int,
    expand: ExpandWildcard,
) -> str:
    if relationship_index is not None:
        return relationship_preview_sql(
            model,
            relationship_index,
            columns_of,
            dialect,
            limit + 1,
            expand_wildcard=expand,
        )
    return logical_table_sql(
        model, logical_id or "", columns_of, dialect, expand_wildcard=expand
    ) + " LIMIT %d" % (limit + 1)


def _row_cap() -> int:
    raw = os.environ.get("CHARTLANE_FEDERATION_ROW_CAP", "50000")
    try:
        cap = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("CHARTLANE_FEDERATION_ROW_CAP must be a positive integer") from exc
    if cap <= 0:
        raise ValueError("CHARTLANE_FEDERATION_ROW_CAP must be a positive integer")
    return cap


def _column_names(columns: Sequence[Any]) -> List[str]:
    names: List[str] = []
    seen: Set[str] = set()
    for index, raw in enumerate(columns):
        base = str(raw) if raw is not None and str(raw) else "column_%d" % (index + 1)
        name = base
        suffix = 2
        while name.lower() in seen:
            name = "%s_%d" % (base, suffix)
            suffix += 1
        seen.add(name.lower())
        names.append(name)
    return names


def _integer_type(values: Sequence[Any]) -> str:
    if any(value < -(1 << 63) or value >= (1 << 63) for value in values):
        return "HUGEINT"
    return "BIGINT"


def _duckdb_type(declared: Any, values: Sequence[Any]) -> str:
    text = str(declared or "").lower()
    integers = bool(values) and all(
        isinstance(value, int) and not isinstance(value, bool) for value in values
    )
    if "bool" in text:
        return "BOOLEAN"
    if "datetime" in text or "timestamp" in text:
        return "TIMESTAMP"
    if text == "date" or ("date" in text and "time" not in text):
        return "DATE"
    if text == "time":
        return "TIME"
    if "int" in text:
        return _integer_type(values) if integers else "BIGINT"
    if any(token in text for token in ("number", "numeric", "decimal", "double", "float", "real")):
        return _integer_type(values) if integers else "DOUBLE"
    if any(token in text for token in ("binary", "bytes", "blob")):
        return "BLOB"
    if any(token in text for token in ("string", "varchar", "char", "text")):
        return "VARCHAR"
    if not values:
        return "VARCHAR"
    if all(isinstance(value, bool) for value in values):
        return "BOOLEAN"
    if integers:
        return _integer_type(values)
    if all(isinstance(value, (int, float, Decimal)) for value in values):
        return "DOUBLE"
    if all(isinstance(value, dt.datetime) for value in values):
        return "TIMESTAMP"
    if all(isinstance(value, dt.date) for value in values):
        return "DATE"
    if all(isinstance(value, dt.time) for value in values):
        return "TIME"
    if all(isinstance(value, bytes) for value in values):
        return "BLOB"
    return "VARCHAR"


def _create_table(
    connection: Any, table_id: str, columns: Sequence[Any],
    types: Sequence[Any], rows: List[List[Any]],
) -> None:
    names = _column_names(columns)
    if not names:
        raise ValueError("physical table %s returned no columns" % table_id)
    if any(len(row) != len(names) for row in rows):
        raise ValueError("physical table %s returned inconsistent rows" % table_id)

    column_types = []
    for index, name in enumerate(names):
        values = [row[index] for row in rows if row[index] is not None]
        declared = types[index] if index < len(types) else None
        column_types.append((name, _duckdb_type(declared, values)))

    expressions = [
        "CAST(NULL AS %s) AS %s" % (kind, _quote(name))
        for name, kind in column_types
    ]
    connection.execute(
        "CREATE TABLE %s AS SELECT %s WHERE 1=0"
        % (_quote(table_id), ", ".join(expressions))
    )
    if not rows:
        return
    statement = "INSERT INTO %s VALUES (%s)" % (
        _quote(table_id),
        ", ".join("?" for _ in names),
    )
    for offset in range(0, len(rows), 1000):
        connection.executemany(statement, rows[offset : offset + 1000])


def _memory_result(connection: Any, sql: str) -> Any:
    cursor = connection.execute(sql)
    description = cursor.description or ()
    return SimpleNamespace(
        columns=[str(item[0]) for item in description],
        types=[map_type(item[1] if len(item) > 1 else None) for item in description],
        rows=[list(row) for row in cursor.fetchall()],
    )


def _close(resource: Any) -> None:
    close = getattr(resource, "close", None)
    if callable(close):
        try:
            close()
        except Exception:
            pass


def _output(result: Any, limit: int, started: float, truncated: bool = False) -> Dict[str, Any]:
    columns = list(getattr(result, "columns", []) or [])
    types = list(getattr(result, "types", []) or [])
    rows = list(getattr(result, "rows", []) or [])
    return {
        "columns": [
            {"name": str(name), "type": str(types[index]) if index < len(types) else "string"}
            for index, name in enumerate(columns)
        ],
        "rows": [[json_safe(value) for value in row] for row in rows[:limit]],
        "truncated": bool(truncated or len(rows) > limit),
        "ms": int(round((time.monotonic() - started) * 1000)),
    }


def _preview(
    model: Mapping[str, Any], connections: Mapping[str, ConnectionIn],
    logical_id: Optional[str], relationship_index: Optional[int],
    limit: int, open_connector: OpenConnector,
) -> Dict[str, Any]:
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 0:
        raise ValueError("limit must be a non-negative integer")
    started = time.monotonic()
    validate_model_sql(model)
    expand = _wildcard_expander(model)
    tables = _used_tables(model, logical_id, relationship_index, expand)
    keys = [_connection_key(table, connections) for table in tables]

    if len(set(keys)) == 1:
        connector = open_connector(connections[keys[0]])
        try:
            dialect = _dialect(connector, connections[keys[0]])
            probed: Dict[str, List[Any]] = {}

            def columns_of(table: Mapping[str, Any]) -> List[Any]:
                table_id = table["id"]
                if table_id not in probed:
                    relation = _relation(table, dialect)
                    probe = connector.execute(
                        "SELECT * FROM %s WHERE 1 = 0" % relation
                    )
                    names = [str(name) for name in probe.columns]
                    types = list(getattr(probe, "types", None) or [])
                    # (name, ChartLane type) when the driver reports types: a pivot of mixed types needs them to cast
                    probed[table_id] = (
                        [(name, map_type(types[i])) for i, name in enumerate(names)]
                        if len(types) == len(names)
                        else names
                    )
                return probed[table_id]

            sql = _final_sql(
                model, logical_id, relationship_index, columns_of, dialect, limit, expand
            )
            return _output(connector.execute(sql), limit, started)
        finally:
            _close(connector)

    cap = _row_cap()
    memory = duckdb.connect(":memory:")
    opened: Dict[str, Any] = {}
    source_truncated = False
    try:
        loaded_columns: Dict[str, List[str]] = {}
        for table, key in zip(tables, keys):
            if key not in opened:
                opened[key] = open_connector(connections[key])
            connector = opened[key]
            dialect = _dialect(connector, connections[key])
            relation = _relation(table, dialect)
            result = connector.execute("SELECT * FROM %s LIMIT %d" % (relation, cap))
            rows = [list(row) for row in result.rows]
            # Reaching the cap means the preview may not represent the full table.
            source_truncated = source_truncated or len(rows) >= cap
            rows = rows[:cap]
            names = _column_names(list(result.columns))
            _create_table(memory, table["id"], names, list(result.types or []), rows)
            loaded_columns[table["id"]] = names

        memory_model = dict(model)
        memory_model["tables"] = [
            {"id": table["id"], "name": table.get("name"), "table": table["id"]}
            if table["id"] in loaded_columns
            else table
            for table in model.get("tables") or []
        ]

        def memory_columns(table: Mapping[str, Any]) -> List[str]:
            return loaded_columns[table["id"]]

        sql = _final_sql(
            memory_model,
            logical_id,
            relationship_index,
            memory_columns,
            "duckdb",
            limit,
            expand,
        )
        return _output(_memory_result(memory, sql), limit, started, source_truncated)
    finally:
        _close(memory)
        for connector in opened.values():
            _close(connector)


def federated_preview(
    model: Mapping[str, Any], connections: Mapping[str, ConnectionIn],
    logical_id: str, limit: int, open_connector: OpenConnector,
) -> Dict[str, Any]:
    """Preview a logical table, federating only when its connections differ."""
    return _preview(model, connections, logical_id, None, limit, open_connector)


def relationship_preview(
    model: Mapping[str, Any], connections: Mapping[str, ConnectionIn],
    relationship_index: int, limit: int, open_connector: OpenConnector,
) -> Dict[str, Any]:
    """Preview a relationship using the same push-down/federation decision."""
    return _preview(model, connections, None, relationship_index, limit, open_connector)


__all__ = ["federated_preview", "relationship_preview"]
