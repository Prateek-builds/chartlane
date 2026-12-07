# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""DATETRUNC support for the calculation language."""
from typing import Dict, Optional

from sqlglot import exp

from chartlane.compiler.date_common import _is_date_only, _string_literal
from chartlane.compiler.funcdef import Ctx, FuncDef, reg

FUNCS: Dict[str, FuncDef] = {}


# ISO parts belong to DATEPART and are deliberately not DATETRUNC units.
_UNIT_ALIASES = {
    "year": "year",
    "yy": "year",
    "yyyy": "year",
    "quarter": "quarter",
    "qq": "quarter",
    "q": "quarter",
    "month": "month",
    "mm": "month",
    "m": "month",
    "dayofyear": "dayofyear",
    "dy": "dayofyear",
    "y": "dayofyear",
    "day": "day",
    "dd": "day",
    "d": "day",
    "weekday": "weekday",
    "dw": "weekday",
    "w": "weekday",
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

# These units discard all time information and therefore retain DATE results
# when their input is a DATE. Time units need a TIMESTAMP result so that the
# time portion can be represented.
_DATE_RESULT_UNITS = frozenset(
    ("year", "quarter", "month", "week", "day", "dayofyear", "weekday")
)

# Offset from Sunday, which is also the weekday of the week arithmetic anchor.
_WEEK_START_OFFSETS = {
    "sunday": 0,
    "monday": 1,
    "tuesday": 2,
    "wednesday": 3,
    "thursday": 4,
    "friday": 5,
    "saturday": 6,
}


def _unit(node: exp.Expression) -> Optional[str]:
    """Normalize a DATETRUNC unit, rejecting non-literals and unknown names."""
    text = _string_literal(node)
    if text is None:
        return None

    key = text.strip().lower()
    if key not in _UNIT_ALIASES:
        raise ValueError("Unsupported date unit: %s" % text)
    return _UNIT_ALIASES[key]


def _date_input(value: exp.Expression, ctx: Ctx) -> bool:
    """Return whether the translator typed the input as DATE.

    The translator's argument types are authoritative and are also what the
    registered ret_fn uses. Inspecting a literal or cast before these types can
    misclassify datetime expressions and make the SQL result disagree with the
    declared result type. The expression inspection remains a fallback for
    direct compiler uses that do not populate ctx.arg_types.
    """
    arg_types = getattr(ctx, "arg_types", []) or []
    if len(arg_types) > 1:
        if arg_types[1] == "date":
            return True
        if arg_types[1] == "datetime":
            return False

    return _is_date_only(value, ctx)


def _start_offset(args, ctx: Ctx) -> Optional[int]:
    """Resolve the explicit week start, or the data source's configured default."""
    if len(args) > 2:
        start = _string_literal(args[2])
        if start is None:
            return None
    else:
        start = getattr(ctx, "start_of_week", "sunday") or "sunday"

    key = start.strip().lower()
    if key not in _WEEK_START_OFFSETS:
        raise ValueError("Unsupported start_of_week: %s" % start)
    return _WEEK_START_OFFSETS[key]


def _portable_week_start(value: exp.Expression, start_offset: int) -> exp.Expression:
    """Return the beginning of value's week without dialect-specific weekday SQL.

    The anchor is a Sunday. A day difference followed by positive modulo
    arithmetic therefore produces a portable Sunday-based weekday number. The
    second modulo shifts that numbering to the requested first day of the week.
    """
    date_value = exp.Cast(this=value, to=exp.DataType.build("DATE"))
    anchor = exp.Cast(
        this=exp.Literal.string("1900-01-07"),
        to=exp.DataType.build("DATE"),
    )
    days = exp.DateDiff(
        this=date_value.copy(),
        expression=anchor,
        unit=exp.var("day"),
    )

    # weekday = MOD(MOD(days, 7) + 7, 7), where Sunday is zero. The
    # additional seven makes the result nonnegative for dates before the
    # anchor as well as after it.
    weekday = exp.Mod(
        this=exp.Paren(
            this=exp.Add(
                this=exp.Mod(this=days, expression=exp.Literal.number(7)),
                expression=exp.Literal.number(7),
            )
        ),
        expression=exp.Literal.number(7),
    )

    # Number of days since the requested week's first day. Adding seven before
    # the outer modulo keeps its input nonnegative for every weekday/start
    # combination.
    shifted = exp.Sub(
        this=exp.Add(
            this=exp.Paren(this=weekday),
            expression=exp.Literal.number(7),
        ),
        expression=exp.Literal.number(start_offset),
    )
    offset = exp.Mod(
        this=exp.Paren(this=shifted),
        expression=exp.Literal.number(7),
    )

    return exp.DateSub(
        this=date_value,
        expression=offset,
        unit=exp.var("day"),
    )


def _build_datetrunc(args, ctx):
    unit = _unit(args[0])
    if unit is None:
        return exp.Null()

    value = args[1]
    date_only = _date_input(value, ctx)
    date_result = date_only and unit in _DATE_RESULT_UNITS

    # A fiscal year starting in month s becomes a calendar year after shifting
    # its dates back by s - 1 months. Only year and quarter truncation use this
    # shifted timeline; all other units retain their calendar meaning.
    fiscal_shift = 0
    if unit in ("year", "quarter"):
        fiscal_shift = getattr(ctx, "fiscal_year_start", 1) - 1

    if unit == "week":
        start_offset = _start_offset(args, ctx)
        if start_offset is None:
            return exp.Null()
        truncated = _portable_week_start(value, start_offset)
    else:
        if fiscal_shift:
            value = exp.DateSub(
                this=value,
                expression=exp.Literal.number(fiscal_shift),
                unit=exp.var("month"),
            )

        # DAYOFYEAR and WEEKDAY identify days for truncation purposes. Always
        # truncate through TIMESTAMP so time units retain the input's time
        # portion; the outer cast restores DATE for date-level results.
        part = "day" if unit in ("dayofyear", "weekday") else unit
        truncated = exp.DateTrunc(
            this=exp.Cast(this=value, to=exp.DataType.build("TIMESTAMP")),
            unit=exp.Literal.string(part),
        )

        if fiscal_shift:
            truncated = exp.DateAdd(
                this=truncated,
                expression=exp.Literal.number(fiscal_shift),
                unit=exp.var("month"),
            )

    target = "DATE" if date_result else "TIMESTAMP"
    return exp.Cast(this=truncated, to=exp.DataType.build(target))


reg(
    FUNCS,
    "DATETRUNC",
    "Date",
    "DATETRUNC(unit, date[, start_of_week])",
    "Truncates a date or datetime to the start of the specified unit.",
    2,
    3,
    "datetime",
    _build_datetrunc,
    ret_fn=lambda types: types[1] if types[1] in ("date", "datetime") else "datetime",
)
