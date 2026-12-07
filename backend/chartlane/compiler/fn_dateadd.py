# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""DATEADD with case-insensitive unit aliases and date/datetime preservation."""
from contextvars import ContextVar
from typing import Dict, List, Optional

from sqlglot import exp

from chartlane.compiler.date_common import _is_date_only, _string_literal
from chartlane.compiler.funcdef import Ctx, FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}

# DATEADD has its own aliases: notably, "w" means weekday (and therefore adds
# days), while "wk" and "ww" mean week. ISO parts belong only to DATEPART.
_UNITS = {
    "year": "year",
    "yy": "year",
    "yyyy": "year",
    "quarter": "quarter",
    "qq": "quarter",
    "q": "quarter",
    "month": "month",
    "mm": "month",
    "m": "month",
    "dayofyear": "day",
    "dy": "day",
    "y": "day",
    "day": "day",
    "dd": "day",
    "d": "day",
    "weekday": "day",
    "dw": "day",
    "w": "day",
    "week": "week",
    "wk": "week",
    "ww": "week",
    "hour": "hour",
    "hh": "hour",
    "minute": "minute",
    "mi": "minute",
    "n": "minute",
    "second": "second",
    "ss": "second",
    "s": "second",
}

# A single interval keeps number expressions usable and preserves the time of
# day for datetime inputs. DuckDB clamps month-based interval arithmetic to the
# last valid day of the destination month, including leap-day transitions.
_INTERVALS = {
    "year": ("1", "YEAR"),
    "quarter": ("3", "MONTH"),
    "month": ("1", "MONTH"),
    "week": ("7", "DAY"),
    "day": ("1", "DAY"),
    "hour": ("1", "HOUR"),
    "minute": ("1", "MINUTE"),
    "second": ("1", "SECOND"),
}

_DATE_RESULT_UNITS = frozenset(("year", "quarter", "month", "week", "day"))

# ret_fn receives the translator's argument-type snapshot, which can be a
# different list from ctx.arg_types. Keep the unit-dependent result of the
# current build in a per-context slot as well as normalizing ctx.arg_types.
# ContextVar avoids sharing this transient state between threads or async tasks.
_EFFECTIVE_RESULT_TYPE = ContextVar("chartlane_dateadd_effective_result_type", default=None)


def _unit(node: exp.Expression) -> Optional[str]:
    """Normalize a DATEADD unit, rejecting ISO-only and unknown parts."""
    text = _string_literal(node)
    if text is None:
        return None
    key = text.strip().lower()
    if key not in _UNITS:
        raise ValueError("Unsupported date unit: %s" % text)
    return _UNITS[key]


def _date_input(value: exp.Expression, ctx: Ctx) -> bool:
    """Whether the third argument is a DATE rather than a datetime.

    Explicit casts and literals take precedence over inferred argument types so
    that datetime literals cannot accidentally be truncated to midnight. For
    columns and calculated expressions, the translator's type is authoritative.
    """
    node = value
    while isinstance(node, exp.Paren):
        node = node.this

    if isinstance(node, exp.CurrentDate):
        return True

    if isinstance(node, exp.Cast):
        target = node.args.get("to")
        if target is not None:
            type_name = target.sql(dialect="duckdb").upper()
            if type_name == "DATE":
                return True
            if "TIMESTAMP" in type_name or type_name == "DATETIME":
                return False

    if isinstance(node, exp.Literal) and node.args.get("is_string"):
        text = str(node.this).strip()
        return ":" not in text and "t" not in text.lower()

    if len(ctx.arg_types) >= 3:
        argument_type = ctx.arg_types[2]
        if argument_type == "date":
            return True
        if argument_type == "datetime":
            return False

    # Also support direct build calls and unknown argument types.
    return _is_date_only(value, ctx)


def _result_type(types: List[str]) -> str:
    """Return the effective type recorded by _build_dateadd.

    DATEADD's result depends on both the input type and the unit. In
    particular, adding an hour, minute, or second to a DATE produces a
    DATETIME. Prefer the type recorded by the corresponding build; the fallback
    keeps direct calls to ret_fn useful: date in, date out, while other inputs
    produce a datetime.
    """
    effective = _EFFECTIVE_RESULT_TYPE.get()
    if effective is not None:
        _EFFECTIVE_RESULT_TYPE.set(None)
        return effective

    if len(types) >= 3 and types[2] == "date":
        return "date"
    return "datetime"


def _build_dateadd(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    # Clear any unconsumed value left by a direct build call before determining
    # the result for this invocation.
    _EFFECTIVE_RESULT_TYPE.set(None)

    unit = _unit(args[0])
    if unit is None:
        return exp.Null()

    number, value = args[1], args[2]
    preserve_date = unit in _DATE_RESULT_UNITS and _date_input(value, ctx)
    result_type = "date" if preserve_date else "datetime"
    target = "DATE" if preserve_date else "TIMESTAMP"
    amount, interval_unit = _INTERVALS[unit]

    # SQL arithmetic propagates NULL from either the number or the date. The
    # number remains an arbitrary expression rather than being folded here.
    # Casting a DATE to TIMESTAMP for time-based units is essential: adding an
    # hour, minute, or second to a DATE produces a DATETIME at midnight plus
    # the requested offset, rather than truncating the result back to a DATE.
    result = sql_template(
        "CAST({0} AS %s) + (INTERVAL '%s' %s * {1})"
        % (target, amount, interval_unit),
        value,
        number,
    )

    # DuckDB produces a TIMESTAMP even when adding whole days to a DATE.
    expression = sql_template("CAST({0} AS %s)" % target, result)

    # ret_fn receives only argument types, whereas DATEADD also depends on the
    # unit. Record the effective type both in ctx.arg_types and in the
    # per-context slot, since the translator may retain its own type snapshot.
    if len(ctx.arg_types) >= 3:
        ctx.arg_types[2] = result_type
    _EFFECTIVE_RESULT_TYPE.set(result_type)

    return expression


reg(
    FUNCS,
    "DATEADD",
    "Date",
    "DATEADD(unit, number, date)",
    "Adds date or time units, clamping month-based shifts to month end.",
    3,
    3,
    "datetime",
    _build_dateadd,
    ret_fn=_result_type,
)
