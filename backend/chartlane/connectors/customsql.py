# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tableau-compatible custom SQL, parameter, initial SQL, and join helpers."""

import datetime as dt
import math
import re
from typing import Any, List, Mapping, Optional, Sequence

import sqlglot
from sqlglot import exp

from chartlane.identity import ViewerContext


class ParameterError(ValueError):
    """Raised when a custom SQL parameter or identity placeholder is invalid."""


__all__ = [
    "ParameterError",
    "substitute_parameters",
    "custom_sql_relation",
    "fill_initial_sql",
    "split_statements",
    "rawsql",
    "join_subquery",
]


_PARAMETER_MARKER = re.compile(r"<Parameters\.([^<>]+)>")
_INITIAL_SQL_MARKER = re.compile(r"\[TableauServerUserFull\]|\[TableauServerUser\]")
_RAWSQL_MARKER = re.compile(r"%([0-9]+)")


def _parameter_literal(value: Any, dialect: str, name: str) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(int(value))
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ParameterError("parameter %r must be finite" % name)
        return repr(value)
    if isinstance(value, str):
        escaped = value
        if str(dialect).lower() == "mysql":
            escaped = escaped.replace("\\", "\\\\")
        escaped = escaped.replace("'", "''")
        return "'" + escaped + "'"
    if isinstance(value, dt.datetime):
        return "TIMESTAMP '%s'" % value.isoformat(sep=" ")
    if isinstance(value, dt.date):
        return "DATE '%s'" % value.isoformat()
    raise ParameterError(
        "unsupported type for parameter %r: %s" % (name, type(value).__name__)
    )


def substitute_parameters(
    sql: str, params: Mapping[str, Any], dialect: str
) -> str:
    """Replace Tableau parameter markers with safely rendered SQL literals."""

    def replace(match: re.Match) -> str:
        name = match.group(1)
        if name not in params:
            raise ParameterError("unknown parameter: %s" % name)
        return _parameter_literal(params[name], dialect, name)

    return _PARAMETER_MARKER.sub(replace, sql)


def _ends_in_line_comment(sql: str) -> bool:
    """Return whether the SQL ends inside a ``--`` comment."""
    state = "normal"
    index = 0
    length = len(sql)

    while index < length:
        char = sql[index]
        following = sql[index + 1] if index + 1 < length else ""

        if state == "normal":
            if char == "'":
                state = "single"
            elif char == '"':
                state = "double"
            elif char == "`":
                state = "backtick"
            elif char == "-" and following == "-":
                state = "line"
                index += 2
                continue
            elif char == "/" and following == "*":
                state = "block"
                index += 2
                continue
            index += 1
            continue

        if state == "single":
            if char == "'":
                if following == "'":
                    index += 2
                    continue
                state = "normal"
            index += 1
            continue

        if state == "double":
            if char == '"':
                if following == '"':
                    index += 2
                    continue
                state = "normal"
            index += 1
            continue

        if state == "backtick":
            if char == "`":
                if following == "`":
                    index += 2
                    continue
                state = "normal"
            index += 1
            continue

        if state == "block":
            if char == "*" and following == "/":
                state = "normal"
                index += 2
                continue
            index += 1
            continue

        if state == "line":
            if char in "\r\n":
                state = "normal"
            index += 1

    return state == "line"


def custom_sql_relation(
    sql: str, params: Mapping[str, Any], dialect: str, alias: str = "t"
) -> str:
    """Wrap substituted custom SQL as a derived table."""
    body = substitute_parameters(sql, params, dialect).rstrip()
    while body.endswith(";"):
        body = body[:-1].rstrip()

    # Without this newline, a final -- comment would comment out the closing
    # parenthesis and the alias.
    separator = "\n" if _ends_in_line_comment(body) else ""
    return "(%s%s) AS %s" % (body, separator, alias)


def fill_initial_sql(
    initial_sql: str, viewer: ViewerContext, dialect: str = "exasol"
) -> str:
    """Fill viewer identity placeholders for use inside SQL string literals."""
    if _INITIAL_SQL_MARKER.search(initial_sql) is None:
        return initial_sql

    username = getattr(viewer, "username", "")
    if not username:
        raise ParameterError("initial SQL identity placeholders require a viewer username")

    full_name = getattr(viewer, "full_name", "") or ""
    replacements = {
        "[TableauServerUser]": username.replace("'", "''"),
        "[TableauServerUserFull]": full_name.replace("'", "''"),
    }
    return _INITIAL_SQL_MARKER.sub(
        lambda match: replacements[match.group(0)], initial_sql
    )


def split_statements(sql: str) -> List[str]:
    """Split SQL on statement semicolons outside quotes and comments."""
    statements: List[str] = []
    state = "normal"
    start = 0
    index = 0
    length = len(sql)

    while index < length:
        char = sql[index]
        following = sql[index + 1] if index + 1 < length else ""

        if state == "normal":
            if char == ";":
                statement = sql[start:index].strip()
                if statement:
                    statements.append(statement)
                index += 1
                start = index
                continue
            if char == "'":
                state = "single"
            elif char == '"':
                state = "double"
            elif char == "`":
                state = "backtick"
            elif char == "-" and following == "-":
                state = "line"
                index += 2
                continue
            elif char == "/" and following == "*":
                state = "block"
                index += 2
                continue
            index += 1
            continue

        if state == "single":
            if char == "'":
                if following == "'":
                    index += 2
                    continue
                state = "normal"
            index += 1
            continue

        if state == "double":
            if char == '"':
                if following == '"':
                    index += 2
                    continue
                state = "normal"
            index += 1
            continue

        if state == "backtick":
            if char == "`":
                if following == "`":
                    index += 2
                    continue
                state = "normal"
            index += 1
            continue

        if state == "line":
            if char in "\r\n":
                state = "normal"
            index += 1
            continue

        if state == "block":
            if char == "*" and following == "/":
                state = "normal"
                index += 2
                continue
            index += 1

    statement = sql[start:].strip()
    if statement:
        statements.append(statement)
    return statements


def rawsql(template: str, args: Sequence[Any], dialect: str) -> str:
    """Expand Tableau RAWSQL %1..%n arguments as parenthesized SQL expressions."""

    def replace(match: re.Match) -> str:
        position = int(match.group(1))
        if position < 1 or position > len(args):
            raise ValueError(
                "RAWSQL argument %d is out of range for %d arguments"
                % (position, len(args))
            )
        return "(%s)" % str(args[position - 1])

    return _RAWSQL_MARKER.sub(replace, template)


def _quoted_identifier(name: str) -> exp.Identifier:
    if not isinstance(name, str) or not name:
        raise ValueError("identifiers must be non-empty strings")
    return exp.Identifier(this=name, quoted=True)


def _table_expression(table: Any, alias: str, dialect: str) -> exp.Expression:
    table_alias = exp.TableAlias(this=_quoted_identifier(alias))

    if isinstance(table, Mapping):
        table_sql = table.get("sql")
        if not isinstance(table_sql, str) or not table_sql.strip():
            raise ValueError("a subquery table must contain non-empty 'sql'")
        parsed = sqlglot.parse_one(table_sql, read=dialect)
        return exp.Subquery(this=parsed, alias=table_alias)

    if not isinstance(table, str):
        raise ValueError("table must be a name, schema.name, or {'sql': ...}")

    parts = table.split(".")
    if len(parts) == 1:
        return exp.Table(
            this=_quoted_identifier(parts[0]),
            alias=table_alias,
        )
    if len(parts) == 2:
        return exp.Table(
            this=_quoted_identifier(parts[1]),
            db=_quoted_identifier(parts[0]),
            alias=table_alias,
        )
    raise ValueError("table names may contain at most one schema qualifier")


def _column_expression(reference: Sequence[str]) -> exp.Column:
    if isinstance(reference, (str, bytes)) or len(reference) != 2:
        raise ValueError("column references must be [alias, column]")
    table_alias, column = reference
    return exp.Column(
        this=_quoted_identifier(column),
        table=_quoted_identifier(table_alias),
    )


_COMPARISON_TYPES = {
    "=": exp.EQ,
    "==": exp.EQ,
    "!=": exp.NEQ,
    "<>": exp.NEQ,
    "<": exp.LT,
    "<=": exp.LTE,
    ">": exp.GT,
    ">=": exp.GTE,
}


def _comparison_expression(condition: Mapping[str, Any]) -> exp.Expression:
    operator = str(condition.get("op", "")).strip().upper()
    comparison_type = _COMPARISON_TYPES.get(operator)
    if comparison_type is None:
        raise ValueError("unsupported join operator: %s" % operator)
    return comparison_type(
        this=_column_expression(condition["left"]),
        expression=_column_expression(condition["right"]),
    )


def join_subquery(
    base: Mapping[str, Any],
    joins: Sequence[Mapping[str, Any]],
    select: Sequence[Sequence[str]],
    dialect: str,
) -> str:
    """Build a quoted, aliased SELECT subquery for in-connection joins."""
    if not isinstance(base, Mapping) or "table" not in base or "alias" not in base:
        raise ValueError("base must contain 'table' and 'alias'")

    select_expressions: List[exp.Expression] = []
    for item in select:
        if isinstance(item, (str, bytes)) or len(item) != 3:
            raise ValueError("select items must be [alias, column, output_name]")
        table_alias, column, output_name = item
        select_expressions.append(
            exp.Alias(
                this=exp.Column(
                    this=_quoted_identifier(column),
                    table=_quoted_identifier(table_alias),
                ),
                alias=_quoted_identifier(output_name),
            )
        )

    if not select_expressions:
        raise ValueError("join_subquery requires at least one select item")

    base_table = _table_expression(base["table"], base["alias"], dialect)
    query_sql = "SELECT %s FROM %s" % (
        ", ".join(expression.sql(dialect=dialect) for expression in select_expressions),
        base_table.sql(dialect=dialect),
    )

    for join_spec in joins:
        if not isinstance(join_spec, Mapping):
            raise ValueError("each join must be a mapping")
        join_type = str(join_spec.get("type", "inner")).strip().lower()
        if join_type not in ("inner", "left", "right", "full"):
            raise ValueError("unsupported join type: %s" % join_type)
        if "table" not in join_spec or "alias" not in join_spec:
            raise ValueError("each join must contain 'table' and 'alias'")

        join_table = _table_expression(
            join_spec["table"], join_spec["alias"], dialect
        )
        combined_condition: Optional[exp.Expression] = None
        for condition in join_spec.get("on", ()) or ():
            comparison = _comparison_expression(condition)
            if combined_condition is None:
                combined_condition = comparison
            else:
                combined_condition = exp.And(
                    this=combined_condition,
                    expression=comparison,
                )

        query_sql += " %s JOIN %s" % (
            join_type.upper(),
            join_table.sql(dialect=dialect),
        )
        if combined_condition is not None:
            query_sql += " ON " + combined_condition.sql(dialect=dialect)

    relation_alias = _quoted_identifier("j").sql(dialect=dialect)
    return "(%s) AS %s" % (query_sql, relation_alias)
