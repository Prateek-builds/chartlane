# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Native SQL pass-through functions for ChartLane calculations."""
import re
from typing import Dict, List, Optional

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError

from chartlane.compiler.funcdef import AGGREGATE, SCALAR, Ctx, FuncDef, reg

FUNCS: Dict[str, FuncDef] = {}

_PLACEHOLDER = re.compile(r"%(\d+)")
_INTEGER_TEXT = re.compile(r"\d+")


def _fallback(
    text: str, values: List[exp.Expression], dialect: str
) -> exp.Expression:
    """Preserve an unparseable native fragment, rendering arguments inline."""

    def replace(match) -> str:
        number = int(match.group(1))
        rendered = values[number - 1].sql(dialect=dialect)
        return "(" + rendered + ")"

    return exp.Var(this=_PLACEHOLDER.sub(replace, text))


def _day_interval_value(node: exp.Expression) -> Optional[exp.Expression]:
    """Return the numeric value of a simple DAY interval, if there is one."""
    while isinstance(node, exp.Paren):
        node = node.this

    if not isinstance(node, exp.Interval):
        return None

    unit = node.args.get("unit")
    if isinstance(unit, str):
        unit_name = unit
    else:
        unit_name = getattr(unit, "name", "") or ""
        if not unit_name and isinstance(unit, exp.Expression):
            unit_name = unit.this if isinstance(unit.this, str) else ""

    if unit_name.upper() != "DAY":
        return None

    value = node.this
    while isinstance(value, exp.Paren):
        value = value.this

    if isinstance(value, exp.Literal):
        if not value.is_string:
            return value.copy()

        # Some dialect parsers represent an unquoted interval value as a
        # string literal. Convert an integral day count back to a number so
        # DuckDB performs date-plus-integer rather than string coercion.
        text = value.this.strip()
        if _INTEGER_TEXT.fullmatch(text):
            return exp.Literal.number(int(text))

    if isinstance(value, exp.Neg) and isinstance(value.this, exp.Literal):
        if not value.this.is_string:
            return value.copy()
        text = value.this.this.strip()
        if _INTEGER_TEXT.fullmatch(text):
            return exp.Neg(this=exp.Literal.number(int(text)))

    return None


def _normalize_duckdb_date_arithmetic(
    node: exp.Expression,
) -> exp.Expression:
    """Keep simple DuckDB date-plus-day arithmetic in the DATE domain.

    DuckDB returns TIMESTAMP for ``DATE + INTERVAL n DAY``, whereas
    ``DATE + n`` adds days and returns DATE. RAWSQL_DATE declares a date
    result, so rewrite simple DAY intervals in its addition and subtraction
    nodes to day counts. This is applied only for DuckDB RAWSQL_DATE
    fragments and does not put a cast around the native SQL result.
    """
    if isinstance(node, exp.Add):
        days = _day_interval_value(node.expression)
        if days is not None:
            node.set("expression", days)
            return node

        days = _day_interval_value(node.this)
        if days is not None:
            date_side = node.expression.copy()
            node.set("this", date_side)
            node.set("expression", days)

    elif isinstance(node, exp.Sub):
        days = _day_interval_value(node.expression)
        if days is not None:
            node.set("expression", days)

    return node


def _build_rawsql(
    args: List[exp.Expression],
    ctx: Ctx,
    result_type: Optional[str] = None,
) -> exp.Expression:
    if (
        not args
        or not isinstance(args[0], exp.Literal)
        or not args[0].is_string
    ):
        raise ValueError(
            "RAWSQL needs a literal SQL string as its first argument"
        )

    text = args[0].this
    values = args[1:]
    marks: Dict[str, exp.Expression] = {}

    def mark(match) -> str:
        number = int(match.group(1))
        if number < 1 or number > len(values):
            raise ValueError(
                f"RAWSQL refers to %{number} but only {len(values)} "
                "argument(s) given"
            )
        identifier = "__rawsql_arg%d__" % number
        marks[identifier] = values[number - 1]
        return identifier

    marked_text = _PLACEHOLDER.sub(mark, text)

    try:
        tree = sqlglot.parse_one(marked_text, read=ctx.dialect)
    except (SqlglotError, ValueError):
        return _fallback(text, values, ctx.dialect)

    if tree is None:
        return _fallback(text, values, ctx.dialect)

    if result_type == "date" and ctx.dialect == "duckdb":
        tree = tree.transform(_normalize_duckdb_date_arithmetic)

    def substitute(node):
        if (
            isinstance(node, exp.Column)
            and not node.table
            and node.name in marks
        ):
            return exp.Paren(this=marks[node.name].copy())
        return node

    return tree.transform(substitute)


def _rawsql_builder(result_type: str):
    """Bind the declared result type without adding a result cast."""

    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return _build_rawsql(args, ctx, result_type)

    return build


_RESULT_TYPES = (
    ("BOOL", "boolean"),
    ("DATE", "date"),
    ("DATETIME", "datetime"),
    ("INT", "integer"),
    ("REAL", "real"),
    ("STR", "string"),
)

for _suffix, _ret in _RESULT_TYPES:
    _name = "RAWSQL_" + _suffix
    reg(
        FUNCS,
        _name,
        "Pass-through",
        _name + '("sql_expr", [arg1], ...)',
        "Evaluates a row-level SQL expression in the data source dialect, "
        "with %1, %2, ... referring to the remaining arguments.",
        1,
        None,
        _ret,
        _rawsql_builder(_ret),
        kind=SCALAR,
    )

for _suffix, _ret in _RESULT_TYPES:
    _name = "RAWSQLAGG_" + _suffix
    reg(
        FUNCS,
        _name,
        "Pass-through",
        _name + '("sql_expr", [arg1], ...)',
        "Evaluates an aggregate SQL expression in the data source dialect, "
        "with %1, %2, ... referring to the remaining arguments.",
        1,
        None,
        _ret,
        _rawsql_builder(_ret),
        kind=AGGREGATE,
    )
