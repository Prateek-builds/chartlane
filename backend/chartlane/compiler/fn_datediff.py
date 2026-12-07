# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""DATEDIFF: count calendar or clock-unit boundaries between two values."""
from typing import Dict, Optional

from sqlglot import exp

from chartlane.compiler.date_common import _string_literal
from chartlane.compiler.funcdef import Ctx, FuncDef, reg

FUNCS: Dict[str, FuncDef] = {}

# DATEDIFF uses the same date-part spelling as the calculation language, but
# ISO parts are intentionally not included: they are DATEPART-only parts.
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

# Offsets are relative to Sunday, which is also the weekday of the anchor used
# by the portable week arithmetic below.
_WEEK_STARTS = {
    "sunday": 0,
    "monday": 1,
    "tuesday": 2,
    "wednesday": 3,
    "thursday": 4,
    "friday": 5,
    "saturday": 6,
}


def _unit(node: exp.Expression) -> Optional[str]:
    """Normalize a literal DATEDIFF unit, rejecting unsupported parts."""
    text = _string_literal(node)
    if text is None:
        return None
    key = text.strip().lower()
    if key not in _UNITS:
        raise ValueError("Unsupported date unit: %s" % text)
    return _UNITS[key]


def _as_date(value: exp.Expression) -> exp.Expression:
    return exp.Cast(this=value.copy(), to=exp.DataType.build("DATE"))


def _as_timestamp(value: exp.Expression) -> exp.Expression:
    return exp.Cast(this=value.copy(), to=exp.DataType.build("TIMESTAMP"))


def _extract(part: str, value: exp.Expression) -> exp.Expression:
    # Give EXTRACT a typed input even when the original argument is a bare
    # NULL, whose type DuckDB cannot otherwise infer for date_part.
    return exp.Extract(this=exp.var(part), expression=_as_timestamp(value))


def _fiscal_shift(value: exp.Expression, ctx: Ctx) -> exp.Expression:
    """Shift a value into the calendar coordinates of its fiscal year.

    Fiscal year and quarter boundaries become ordinary calendar boundaries
    after subtracting the number of months by which the fiscal year is offset.
    The timestamp cast also gives the month subtraction a typed input when the
    original argument is a bare NULL. Calendar years need no additional node,
    keeping their generated SQL unchanged.
    """
    start = getattr(ctx, "fiscal_year_start", 1)
    if start == 1:
        return value
    return exp.DateSub(
        this=_as_timestamp(value),
        expression=exp.Literal.number(start - 1),
        unit=exp.var("month"),
    )


def _anchor() -> exp.Expression:
    # 1900-01-07 was a Sunday. Day differences from this fixed date provide a
    # dialect-independent weekday numbering scheme.
    return exp.Cast(
        this=exp.Literal.string("1900-01-07"),
        to=exp.DataType.build("DATE"),
    )


def _mod7(value: exp.Expression) -> exp.Expression:
    """Modulo seven with explicit parentheses around a compound operand.

    Programmatically built sqlglot trees do not necessarily acquire the
    parentheses needed when rendered as an infix `%` expression. Keeping the
    Paren node explicit makes the same tree correct for both function-style
    MOD and infix-style dialect renderers.
    """
    return exp.Mod(
        this=exp.Paren(this=value),
        expression=exp.Literal.number(7),
    )


def _week_start(value: exp.Expression, start_offset: int) -> exp.Expression:
    """Return the configured start of the value's week as a DATE expression."""
    date = _as_date(value)
    days = exp.DateDiff(
        this=date.copy(),
        expression=_anchor(),
        unit=exp.var("day"),
    )

    # Normalize the day since Sunday to 0..6. The positive modulo also handles
    # dates before the anchor on dialects whose remainder can be negative.
    day_since_sunday = _mod7(
        exp.Add(
            this=exp.Mod(this=days, expression=exp.Literal.number(7)),
            expression=exp.Literal.number(7),
        )
    )

    # Adding seven before subtracting the week-start offset keeps this operand
    # positive. The outer modulo is therefore the number of days to subtract
    # from date to reach its configured week start.
    shifted = exp.Sub(
        this=exp.Add(
            this=day_since_sunday,
            expression=exp.Literal.number(7),
        ),
        expression=exp.Literal.number(start_offset),
    )
    offset_days = _mod7(shifted)
    return exp.DateSub(
        this=date,
        expression=offset_days,
        unit=exp.var("day"),
    )


def _week_day_number(value: exp.Expression, start_offset: int) -> exp.Expression:
    """Day number of the value's week start, relative to the Sunday anchor."""
    return exp.DateDiff(
        this=_week_start(value, start_offset),
        expression=_anchor(),
        unit=exp.var("day"),
    )


def _week_diff(
    first: exp.Expression, second: exp.Expression, start_offset: int
) -> exp.Expression:
    # Week starts for a given start_of_week are always seven days apart. Use
    # floating-point division followed by FLOOR rather than dialect-specific
    # integer division, then return an INTEGER as required by DATEDIFF.
    elapsed_days = exp.Sub(
        this=_week_day_number(second, start_offset),
        expression=_week_day_number(first, start_offset),
    )
    divided = exp.Div(
        this=exp.Cast(
            this=elapsed_days,
            to=exp.DataType.build("DOUBLE"),
        ),
        expression=exp.Literal.number(7),
    )
    return exp.Cast(
        this=exp.Floor(this=divided),
        to=exp.DataType.build("INTEGER"),
    )


def _month_number(value: exp.Expression) -> exp.Expression:
    return exp.Add(
        this=exp.Mul(
            this=_extract("year", value),
            expression=exp.Literal.number(12),
        ),
        expression=_extract("month", value),
    )


def _quarter_number(value: exp.Expression) -> exp.Expression:
    return exp.Add(
        this=exp.Mul(
            this=_extract("year", value),
            expression=exp.Literal.number(4),
        ),
        expression=_extract("quarter", value),
    )


def _clock_diff(
    part: str, first: exp.Expression, second: exp.Expression
) -> exp.Expression:
    """Count clock-unit boundaries after normalizing both input types."""
    start = exp.DateTrunc(
        this=_as_timestamp(first),
        unit=exp.var(part),
    )
    end = exp.DateTrunc(
        this=_as_timestamp(second),
        unit=exp.var(part),
    )
    return exp.DateDiff(
        this=end,
        expression=start,
        unit=exp.var(part),
    )


def _start_offset(args, ctx: Ctx) -> Optional[int]:
    """Resolve an explicit start_of_week, or the data source default."""
    if len(args) > 3:
        start = _string_literal(args[3])
        if start is None:
            return None
    else:
        start = ctx.start_of_week or "sunday"

    key = start.strip().lower()
    if key not in _WEEK_STARTS:
        raise ValueError("Unsupported start_of_week: %s" % start)
    return _WEEK_STARTS[key]


def _build_datediff(args, ctx: Ctx) -> exp.Expression:
    unit = _unit(args[0])
    if unit is None:
        return exp.Null()

    first, second = args[1], args[2]

    if unit == "week":
        start_offset = _start_offset(args, ctx)
        if start_offset is None:
            return exp.Null()
        return _week_diff(first, second, start_offset)

    if unit in ("year", "quarter"):
        # Both operands must use the same fiscal coordinates so that crossing
        # a fiscal year or quarter boundary is counted exactly once.
        first = _fiscal_shift(first, ctx)
        second = _fiscal_shift(second, ctx)

    if unit == "year":
        return exp.Sub(
            this=_extract("year", second),
            expression=_extract("year", first),
        )

    if unit == "quarter":
        # Parenthesize both compound operands. Without the right-hand Paren,
        # rendering would produce a + b - c + d instead of (a + b) - (c + d).
        return exp.Sub(
            this=exp.Paren(this=_quarter_number(second)),
            expression=exp.Paren(this=_quarter_number(first)),
        )

    if unit == "month":
        return exp.Sub(
            this=exp.Paren(this=_month_number(second)),
            expression=exp.Paren(this=_month_number(first)),
        )

    # DAYOFYEAR and WEEKDAY are day-granularity parts for DATEDIFF. Casting to
    # DATE counts midnight boundaries and permits DATE/DATETIME mixtures.
    if unit in ("day", "dayofyear", "weekday"):
        return exp.DateDiff(
            this=_as_date(second),
            expression=_as_date(first),
            unit=exp.var("day"),
        )

    return _clock_diff(unit, first, second)


reg(
    FUNCS,
    "DATEDIFF",
    "Date",
    "DATEDIFF(unit, start, end[, start_of_week])",
    "Counts unit boundaries crossed from start to end.",
    3,
    4,
    "integer",
    _build_datediff,
)
