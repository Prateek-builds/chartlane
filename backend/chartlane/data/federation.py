# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Load cross-connection model tables into one in-memory DuckDB database."""
import json
from typing import Any, Dict, Tuple

import duckdb
import pandas as pd
from sqlglot import exp

from chartlane.connectors.base import QueryResult


_INTEGER_TYPES = {
    "TINYINT", "SMALLINT", "INTEGER", "BIGINT", "HUGEINT",
    "UTINYINT", "USMALLINT", "UINTEGER", "UBIGINT", "UHUGEINT",
    "INT", "INT1", "INT2", "INT4", "INT8", "INT16", "INT128",
}


def is_federated(datasource: dict) -> bool:
    """Whether any model table uses a connection or kind other than the source's."""
    model = datasource.get("model") or {}
    if not isinstance(model, dict):
        return False
    own_kind = datasource.get("kind")
    own_connection = json.dumps(datasource.get("connection"), sort_keys=True)
    for table in model.get("tables") or []:
        if table.get("kind", own_kind) != own_kind:
            return True
        connection = table.get("connection")
        if isinstance(connection, dict):
            if json.dumps(connection, sort_keys=True) != own_connection:
                return True
    return False


def _chartlane_type(type_code: Any) -> str:
    name = str(type_code).strip().upper()
    if name in _INTEGER_TYPES:
        return "integer"
    if name in {"DOUBLE", "FLOAT", "REAL"} or name.startswith(("DECIMAL", "NUMERIC")):
        return "real"
    if name == "DATE":
        return "date"
    if name.startswith("TIMESTAMP") or name == "DATETIME":
        return "datetime"
    if name in {"BOOLEAN", "BOOL"}:
        return "boolean"
    return "string"


class LocalDuckRunner:
    """Query runner for the temporary federation database."""

    def __init__(self, con: Any):
        self.con = con

    def execute(self, sql: str) -> QueryResult:
        cursor = self.con.execute(sql)
        description = cursor.description or []
        columns = [entry[0] for entry in description]
        types = [_chartlane_type(entry[1]) for entry in description]
        return QueryResult(columns=columns, types=types, rows=cursor.fetchall())

    def close(self) -> None:
        self.con.close()


def _relation_sql(table: Dict[str, Any], dialect: str) -> str:
    if table.get("custom_sql"):
        return "(%s)" % table["custom_sql"]
    parts = str(table["table"]).split(".")
    identifiers = [exp.to_identifier(part, quoted=True) for part in parts]
    relation = exp.Table(
        this=identifiers[-1],
        db=identifiers[-2] if len(identifiers) > 1 else None,
        catalog=identifiers[-3] if len(identifiers) > 2 else None,
    )
    return relation.sql(dialect=dialect)


def load_federation(
    datasource: dict, runner_for: Any, max_rows: int = 2000000
) -> Tuple[LocalDuckRunner, dict]:
    """Materialize every physical model table and return a DuckDB-local model."""
    model = datasource.get("model") or {}
    local_model = dict(model)
    local_model["tables"] = []
    local = LocalDuckRunner(duckdb.connect(":memory:"))
    try:
        for table in model.get("tables") or []:
            runner, dialect = runner_for(table)
            result = runner.execute("SELECT * FROM %s" % _relation_sql(table, dialect))
            rows = list(result.rows)
            if len(rows) > max_rows:
                raise ValueError(
                    "federated table %s is too large: use an extract" % table["name"]
                )
            local_name = "fed_%s" % table["id"]
            frame = pd.DataFrame(rows, columns=list(result.columns))
            local.con.register("_fed_frame", frame)
            try:
                quoted_name = exp.to_identifier(local_name, quoted=True).sql(dialect="duckdb")
                local.con.execute(
                    "CREATE TABLE %s AS SELECT * FROM _fed_frame" % quoted_name
                )
            finally:
                local.con.unregister("_fed_frame")
            local_model["tables"].append(
                {"id": table["id"], "name": table["name"], "table": local_name}
            )
        return local, local_model
    except Exception:
        local.close()
        raise
