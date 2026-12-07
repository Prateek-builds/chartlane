# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Render compiler SQL for ChartLane's supported database dialects."""

from typing import Any, Optional

import re

import sqlglot
from sqlglot import exp
from sqlglot.dialects import DuckDB, Exasol, Postgres, Trino

from chartlane.compiler.dialects.functions import adapt_functions


DIALECTS = ("duckdb", "exasol", "trino", "mysql", "postgres")

_ALIASES = {
    "duckdb": "duckdb",
    "exasol": "exasol",
    "trino": "trino",
    "presto": "trino",
    "prestodb": "trino",
    "mysql": "mysql",
    "postgres": "postgres",
    "postgresql": "postgres",
    "pg": "postgres",
}


def get_dialect(name: str) -> str:
    """Return the canonical dialect name, or raise for an unknown dialect."""
    key = name.strip().lower() if isinstance(name, str) else ""
    try:
        return _ALIASES[key]
    except KeyError:
        raise ValueError("Unknown SQL dialect: {!r}".format(name)) from None


_TRAILING_NULLS = re.compile(r"(\s+NULLS\s+(FIRST|LAST))+\s*$", re.IGNORECASE)


class _ExplicitNullsGenerator:
    """Keep an explicitly requested NULLS clause even when it is the dialect default.

    Some sqlglot generators (Postgres: NULLS are "large") add a NULLS clause of their own to a DESC key
    that has none; render without ours, drop whatever the generator appended, then write exactly one.
    """

    def ordered_sql(self, expression: exp.Ordered) -> str:
        nulls_first = expression.args.get("nulls_first")
        if nulls_first is None:
            return super().ordered_sql(expression)

        without_nulls = expression.copy()
        without_nulls.set("nulls_first", None)
        rendered = _TRAILING_NULLS.sub("", super().ordered_sql(without_nulls))
        return "{} NULLS {}".format(rendered, "FIRST" if nulls_first else "LAST")


class _DuckDB(DuckDB):
    class Generator(_ExplicitNullsGenerator, DuckDB.Generator):
        pass


class _Exasol(Exasol):
    class Generator(_ExplicitNullsGenerator, Exasol.Generator):
        pass


class _Trino(Trino):
    class Generator(_ExplicitNullsGenerator, Trino.Generator):
        pass


class _Postgres(Postgres):
    class Generator(_ExplicitNullsGenerator, Postgres.Generator):
        pass


_WRITE_DIALECTS = {
    "duckdb": _DuckDB,
    "exasol": _Exasol,
    "trino": _Trino,
    "mysql": "mysql",
    "postgres": _Postgres,
}


def _integer_division(tree: exp.Expression, dialect: str) -> exp.Expression:
    # Postgres and Trino can otherwise perform integer division for `/`.
    if dialect in ("postgres", "trino"):
        for division in list(tree.find_all(exp.Div)):
            division.set(
                "this",
                exp.Cast(
                    this=division.this.copy(),
                    to=exp.DataType.build("DOUBLE"),
                ),
            )

    if dialect not in ("exasol", "postgres", "trino"):
        # DuckDB supports // and MySQL's generator emits the DIV operator.
        return tree

    for division in reversed(list(tree.find_all(exp.IntDiv))):
        left = division.this.copy()
        right = division.expression.copy()
        if dialect == "exasol":
            replacement: exp.Expression = exp.Anonymous(
                this="DIV", expressions=[left, right]
            )
        else:
            # CAST truncates toward zero, matching integer DIV semantics.
            replacement = exp.Cast(
                this=exp.Div(this=left, expression=right),
                to=exp.DataType.build("BIGINT"),
            )
        division.replace(replacement)
    return tree


def _null_ordering(
    tree: exp.Expression, dialect: str, nulls: Optional[str]
) -> exp.Expression:
    if nulls is None:
        return tree
    mode = nulls.lower()
    if mode not in ("smallest", "largest"):
        raise ValueError("nulls must be 'smallest', 'largest', or None")

    for order in list(tree.find_all(exp.Order)):
        expressions = []
        for ordered in order.expressions:
            if not isinstance(ordered, exp.Ordered):
                expressions.append(ordered)
                continue

            descending = bool(ordered.args.get("desc"))
            nulls_first = not descending if mode == "smallest" else descending

            if dialect != "mysql":
                ordered.set("nulls_first", nulls_first)
                expressions.append(ordered)
                continue

            # MySQL natively treats NULL as the smallest value and never
            # accepts NULLS FIRST/LAST. Add a key only for the opposite order.
            native_nulls_first = not descending
            if nulls_first != native_nulls_first:
                is_null = exp.Is(
                    this=ordered.this.copy(), expression=exp.Null()
                )
                expressions.append(
                    exp.Ordered(
                        this=is_null,
                        desc=descending,
                        nulls_first=native_nulls_first,
                    )
                )
            # nulls_first must be the MySQL-native value, otherwise sqlglot
            # emulates NULLS LAST with its own CASE key.
            ordered.set("nulls_first", native_nulls_first)
            expressions.append(ordered)

        order.set("expressions", expressions)
    return tree


def _limit_offset(
    tree: exp.Expression, limit: Optional[int], offset: Optional[int]
) -> exp.Expression:
    if limit is not None:
        tree.set(
            "limit", exp.Limit(expression=exp.Literal.number(limit))
        )
    if offset is not None:
        tree.set(
            "offset", exp.Offset(expression=exp.Literal.number(offset))
        )
    return tree


def render(
    tree_or_sql: Any,
    dialect: str,
    *,
    read: str = "duckdb",
    limit: Optional[int] = None,
    offset: Optional[int] = None,
    nulls: Optional[str] = "smallest",
    pretty: bool = False,
) -> str:
    """Compile DuckDB-syntax SQL or an expression tree for a target dialect."""
    target = get_dialect(dialect)
    if isinstance(tree_or_sql, exp.Expression):
        tree = tree_or_sql.copy()
    elif isinstance(tree_or_sql, str):
        tree = sqlglot.parse_one(tree_or_sql, read=read)
    else:
        raise TypeError("tree_or_sql must be SQL text or a sqlglot Expression")

    tree = _integer_division(tree, target)
    tree = _null_ordering(tree, target, nulls)
    tree = _limit_offset(tree, limit, offset)
    tree = adapt_functions(tree, target)
    text = tree.sql(dialect=_WRITE_DIALECTS[target], pretty=pretty)
    if "CHARTLANE_TUPLES" in text:
        from chartlane.compiler.dialects.big_tuples import expand

        text = expand(text, target)     # large tuple selections are written as text, never parsed (see big_tuples.py)
    return text


__all__ = ["DIALECTS", "get_dialect", "render"]
