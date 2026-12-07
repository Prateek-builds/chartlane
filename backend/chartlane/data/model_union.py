# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile physical-table unions into dialect-specific SQL."""

from typing import Any, Callable, Iterable, List, Mapping, Optional

import sqlglot
from sqlglot import expressions as exp


Table = Mapping[str, Any]
ColumnsOf = Callable[[Table], Iterable[Any]]

__all__ = ["union_columns", "union_select"]


def _column_names(table: Table, columns_of: ColumnsOf) -> List[str]:
    """Accept plain column names or (name, type) metadata tuples."""
    names: List[str] = []
    for column in columns_of(table):
        names.append(column if isinstance(column, str) else column[0])
    return names


def _output_columns(
    member_columns: Iterable[Iterable[str]], add_source: bool
) -> List[str]:
    """Collect distinct data columns in first-seen order."""
    output: List[str] = []
    seen = set()

    for columns in member_columns:
        for name in columns:
            if name not in seen:
                seen.add(name)
                output.append(name)

    if add_source:
        output.append("Table Name")
    return output


def union_columns(
    union: Mapping[str, Any],
    tables_by_id: Mapping[str, Table],
    columns_of: ColumnsOf,
) -> Optional[List[str]]:
    """Return union output names, or None when file columns are unknown."""
    if "wildcard" in union:
        return None

    member_columns = (
        _column_names(tables_by_id[table_id], columns_of)
        for table_id in union.get("tables", [])
    )
    return _output_columns(member_columns, bool(union.get("addSourceColumn")))


def _identifier(name: str) -> exp.Identifier:
    return exp.Identifier(this=name, quoted=True)


def _column(name: str) -> exp.Column:
    # Construct Column directly so dots in column names are not qualifiers.
    return exp.Column(this=_identifier(name))


def _alias(expression: exp.Expression, name: str) -> exp.Alias:
    return exp.Alias(this=expression, alias=_identifier(name))


def _table_relation(table_name: str) -> exp.Table:
    """Quote every part of a table, schema.table, or catalog.schema.table."""
    parts = table_name.split(".")
    if len(parts) > 3:
        raise ValueError("physical table names support at most catalog.schema.table")

    identifiers = [_identifier(part) for part in parts]
    arguments = {"this": identifiers[-1]}
    if len(identifiers) >= 2:
        arguments["db"] = identifiers[-2]
    if len(identifiers) == 3:
        arguments["catalog"] = identifiers[-3]
    return exp.Table(**arguments)


def _relation(table: Table, dialect: str) -> exp.Expression:
    if "custom_sql" in table:
        # native custom SQL is bound untouched (a Var renders verbatim): never parsed and re-rendered
        return exp.Var(this="(%s)" % str(table["custom_sql"]).strip().rstrip(";"))
    return _table_relation(str(table["table"]))


def _member_select(
    table: Table,
    own_columns: Iterable[str],
    data_columns: Iterable[str],
    add_source: bool,
    dialect: str,
) -> exp.Select:
    """Project one member onto the shared, name-aligned output schema."""
    own = set(own_columns)
    projections = [
        _column(name) if name in own else _alias(exp.Null(), name)
        for name in data_columns
    ]

    if add_source:
        table_name = exp.Literal.string(str(table["name"]))
        projections.append(_alias(table_name, "Table Name"))

    return exp.Select(expressions=projections).from_(_relation(table, dialect))


def _wildcard_path(wildcard: Mapping[str, Any]) -> str:
    folder = str(wildcard.get("folder") or "")
    pattern = str(wildcard["pattern"])
    if not folder:
        return pattern
    separator = "" if folder.endswith(("/", "\\")) else "/"
    return folder + separator + pattern


def _file_reader(pattern: str) -> str:
    lowered = pattern.lower()
    if lowered.endswith(".parquet"):
        return "read_parquet"
    if lowered.endswith((".json", ".ndjson")):
        return "read_json_auto"
    return "read_csv_auto"


def _source_name_expression() -> exp.Expression:
    """Remove the directory and final extension from DuckDB's filename."""
    filename = _column("filename")
    basename = exp.func(
        "regexp_extract",
        filename,
        exp.Literal.string(r"[^/\\]+$"),
    )
    return exp.func(
        "regexp_replace",
        basename,
        exp.Literal.string(r"[.][^.]*$"),
        exp.Literal.string(""),
    )


def _wildcard_select(union: Mapping[str, Any], dialect: str) -> str:
    if dialect.lower() != "duckdb":
        raise ValueError(
            "wildcard unions read files: only DuckDB supports wildcard unions"
        )

    wildcard = union["wildcard"]
    pattern = str(wildcard["pattern"])
    path = _wildcard_path(wildcard)
    reader = _file_reader(pattern)

    path_literal = exp.Literal.string(path).sql(dialect="duckdb")
    relation = f"{reader}({path_literal}, union_by_name=true, filename=true)"

    if union.get("addSourceColumn"):
        source_name = _source_name_expression().sql(dialect="duckdb")
        text = (
            'SELECT * EXCLUDE ("filename"), '
            f'{source_name} AS "Table Name" FROM {relation}'
        )
    else:
        text = f"SELECT * FROM {relation}"

    return sqlglot.parse_one(text, read="duckdb").sql(dialect=dialect)


def union_select(
    union: Mapping[str, Any],
    tables_by_id: Mapping[str, Table],
    columns_of: ColumnsOf,
    dialect: str = "duckdb",
) -> str:
    """Build a UNION ALL whose branches share one name-aligned projection."""
    if "wildcard" in union:
        return _wildcard_select(union, dialect)

    tables = [tables_by_id[table_id] for table_id in union.get("tables", [])]
    if not tables:
        raise ValueError("a union needs at least one member table")

    member_columns = [_column_names(table, columns_of) for table in tables]
    add_source = bool(union.get("addSourceColumn"))
    output_columns = _output_columns(member_columns, add_source)
    data_columns = output_columns[:-1] if add_source else output_columns

    selects = [
        _member_select(
            table,
            own_columns,
            data_columns,
            add_source,
            dialect,
        )
        for table, own_columns in zip(tables, member_columns)
    ]

    query: exp.Expression = selects[0]
    for select in selects[1:]:
        query = exp.Union(this=query, expression=select, distinct=False)

    return query.sql(dialect=dialect)
