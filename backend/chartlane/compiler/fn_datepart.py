# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""DATEPART and DATENAME, including configurable weeks and portable ISO week-date parts."""
from typing import Dict, List, Optional

from sqlglot import exp

from chartlane.compiler.date_common import _string_literal
from chartlane.compiler.funcdef import Ctx, FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}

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
    "iso-year": "iso-year",
    "iso-quarter": "iso-quarter",
    "iso-week": "iso-week",
    "iso-weekday": "iso-weekday",
}

_ISO_UNITS = {"iso-year", "iso-quarter", "iso-week", "iso-weekday"}

_EXTRACT_PARTS = {
    "year": "YEAR",
    "quarter": "QUARTER",
    "month": "MONTH",
    "day": "DAY",
    "hour": "HOUR",
    "minute": "MINUTE",
    "second": "SECOND",
}

_START_OFFSETS = {
    "sunday": 0,
    "monday": 1,
    "tuesday": 2,
    "wednesday": 3,
    "thursday": 4,
    "friday": 5,
    "saturday": 6,
}

_MONTH_NAMES = (
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
)
_WEEKDAY_NAMES = (
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
)


def _unit(node: exp.Expression, allow_iso: bool) -> Optional[str]:
    """Normalize a literal date-part name, including its abbreviations."""
    text = _string_literal(node)
    if text is None:
        return None
    unit = _UNITS.get(text.strip().lower())
    if unit is None or (unit in _ISO_UNITS and not allow_iso):
        raise ValueError("Unsupported date unit: %s" % text)
    return unit


def _start_offset(args: List[exp.Expression], ctx: Ctx) -> Optional[int]:
    """Resolve an explicit start_of_week, or the data source's configured default."""
    if len(args) > 2:
        name = _string_literal(args[2])
        if name is None:
            return None
    else:
        name = getattr(ctx, "start_of_week", "sunday") or "sunday"

    normalized = str(name).strip().lower()
    if normalized not in _START_OFFSETS:
        raise ValueError("Unsupported start_of_week: %s" % name)
    return _START_OFFSETS[normalized]


def _extract_source(value: exp.Expression) -> exp.Expression:
    """Give untyped literals a temporal type without restricting TIME values."""
    node = value
    while isinstance(node, exp.Paren):
        node = node.this

    if isinstance(node, exp.Null):
        return exp.Cast(
            this=value.copy(),
            to=exp.DataType.build("TIMESTAMP"),
        )

    if isinstance(node, exp.Literal) and node.args.get("is_string"):
        # Without an explicit cast, DuckDB may bind EXTRACT on a string literal
        # as a DATE extraction, discarding the literal's time of day.
        return exp.Cast(
            this=value.copy(),
            to=exp.DataType.build("TIMESTAMP"),
        )

    return value


def _cast_integer(value: exp.Expression) -> exp.Expression:
    return exp.Cast(this=value, to=exp.DataType.build("INTEGER"))


def _extract(part: str, value: exp.Expression) -> exp.Expression:
    """Extract an integer part from a DATE, TIMESTAMP, or TIME-compatible value."""
    extracted = exp.Extract(
        this=exp.Var(this=part),
        expression=_extract_source(value),
    )
    return _cast_integer(extracted)


def _fiscal_shift(value: exp.Expression, ctx: Ctx) -> exp.Expression:
    """Shift a value so calendar year/quarter extraction yields its fiscal part."""
    start = int(getattr(ctx, "fiscal_year_start", 1) or 1)
    if start == 1:
        return value

    return exp.DateSub(
        this=_extract_source(value),
        expression=exp.Literal.number(start - 1),
        unit=exp.var("month"),
    )


def _as_date(value: exp.Expression) -> exp.Expression:
    return exp.Cast(this=value.copy(), to=exp.DataType.build("DATE"))


def _date_anchor(monday: bool = False) -> exp.Expression:
    """Return the fixed Monday or Sunday anchor used for weekday arithmetic."""
    if monday:
        return sql_template("DATE '1900-01-01'")
    return sql_template("DATE '1900-01-07'")


def _days_since(value: exp.Expression, monday: bool = False) -> exp.Expression:
    return exp.DateDiff(
        this=_as_date(value),
        expression=_date_anchor(monday),
        unit=exp.var("day"),
    )


def _positive_mod7(value: exp.Expression) -> exp.Expression:
    """A nonnegative remainder for either positive or negative day differences."""
    return sql_template("MOD(MOD({0}, 7) + 7, 7)", value)


def _offset_from_days(days: exp.Expression, start: int) -> exp.Expression:
    """Days elapsed since the beginning of the week containing a date."""
    return sql_template(
        "MOD(MOD({0}, 7) + 7 - %d, 7)" % start,
        days,
    )


def _weekday_number(value: exp.Expression, start: int) -> exp.Expression:
    offset = _offset_from_days(_days_since(value), start)
    return sql_template("CAST({0} + 1 AS INTEGER)", offset)


def _week_start(value: exp.Expression, start: int) -> exp.Expression:
    date_value = _as_date(value)
    days = exp.DateDiff(
        this=date_value.copy(),
        expression=_date_anchor(),
        unit=exp.var("day"),
    )
    offset = _offset_from_days(days, start)
    return exp.DateSub(
        this=date_value,
        expression=offset,
        unit=exp.var("day"),
    )


def _day_of_year(value: exp.Expression) -> exp.Expression:
    return _cast_integer(exp.DayOfYear(this=_extract_source(value)))


def _january_first(value: exp.Expression) -> exp.Expression:
    """January 1 of the value's calendar year, without dialect-specific date construction."""
    date_value = _as_date(value)
    elapsed = exp.Paren(
        this=exp.Sub(
            this=exp.DayOfYear(this=date_value.copy()),
            expression=exp.Literal.number(1),
        )
    )
    return exp.DateSub(
        this=date_value,
        expression=elapsed,
        unit=exp.var("day"),
    )


def _calendar_week_number(value: exp.Expression, start: int) -> exp.Expression:
    """Week number where week 1 is the week containing January 1."""
    current_week_start = _week_start(value, start)
    first_week_start = _week_start(_january_first(value), start)
    elapsed_days = exp.DateDiff(
        this=current_week_start,
        expression=first_week_start,
        unit=exp.var("day"),
    )
    return sql_template(
        "CAST(FLOOR(CAST({0} AS DOUBLE) / 7) + 1 AS INTEGER)",
        elapsed_days,
    )


def _iso_thursday(value: exp.Expression) -> exp.Expression:
    """The Thursday that determines a date's ISO year and ISO week number."""
    date_value = _as_date(value)
    days = exp.DateDiff(
        this=date_value.copy(),
        expression=_date_anchor(monday=True),
        unit=exp.var("day"),
    )
    monday_based_index = _positive_mod7(days)
    shift = exp.Paren(
        this=exp.Sub(
            this=exp.Literal.number(3),
            expression=monday_based_index,
        )
    )
    return exp.DateAdd(
        this=date_value,
        expression=shift,
        unit=exp.var("day"),
    )


def _iso_week(value: exp.Expression) -> exp.Expression:
    thursday = _iso_thursday(value)
    day_of_year = exp.DayOfYear(this=thursday)
    return sql_template(
        "CAST(FLOOR(CAST(({0} - 1) AS DOUBLE) / 7) + 1 AS INTEGER)",
        day_of_year,
    )


def _iso_weekday(value: exp.Expression) -> exp.Expression:
    monday_based_index = _positive_mod7(_days_since(value, monday=True))
    return sql_template("CAST({0} + 1 AS INTEGER)", monday_based_index)


def _iso_quarter(value: exp.Expression) -> exp.Expression:
    """Return the quarter of the ISO week-date year.

    ISO quarters comprise weeks 1-13, 14-26, 27-39, and 40-52; the
    occasional week 53 belongs to the fourth quarter.
    """
    week = _iso_week(value)
    return sql_template(
        "CAST(CASE "
        "WHEN {0} BETWEEN 1 AND 13 THEN 1 "
        "WHEN {0} BETWEEN 14 AND 26 THEN 2 "
        "WHEN {0} BETWEEN 27 AND 39 THEN 3 "
        "WHEN {0} BETWEEN 40 AND 53 THEN 4 "
        "ELSE NULL END AS INTEGER)",
        week,
    )


def _build_datepart(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    unit = _unit(args[0], allow_iso=True)
    if unit is None:
        return exp.Null()
    value = args[1]

    if unit == "week":
        start = _start_offset(args, ctx)
        if start is None:
            return exp.Null()
        return _calendar_week_number(value, start)

    if unit == "weekday":
        start = _start_offset(args, ctx)
        if start is None:
            return exp.Null()
        return _weekday_number(value, start)

    if unit == "dayofyear":
        return _day_of_year(value)

    if unit == "iso-year":
        return _extract("YEAR", _iso_thursday(value))

    if unit == "iso-week":
        return _iso_week(value)

    if unit == "iso-weekday":
        return _iso_weekday(value)

    if unit == "iso-quarter":
        return _iso_quarter(value)

    if unit in ("year", "quarter"):
        value = _fiscal_shift(value, ctx)

    return _extract(_EXTRACT_PARTS[unit], value)


def _build_datename(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    unit = _unit(args[0], allow_iso=False)
    if unit is None:
        return exp.Null()
    value = args[1]

    if unit == "month":
        whens = " ".join(
            "WHEN %d THEN '%s'" % (number, name)
            for number, name in enumerate(_MONTH_NAMES, 1)
        )
        return sql_template(
            "CASE {0} " + whens + " ELSE NULL END",
            _extract("MONTH", value),
        )

    if unit == "weekday":
        # Weekday names describe the actual calendar day and therefore must not
        # rotate when the data source has a non-Sunday start_of_week.
        weekday = _weekday_number(value, 0)
        whens = " ".join(
            "WHEN %d THEN '%s'" % (number, name)
            for number, name in enumerate(_WEEKDAY_NAMES, 1)
        )
        return sql_template(
            "CASE {0} " + whens + " ELSE NULL END",
            weekday,
        )

    part = _build_datepart([exp.Literal.string(unit), value], ctx)
    return sql_template("CAST({0} AS VARCHAR)", part)


reg(
    FUNCS,
    "DATEPART",
    "Date",
    "DATEPART(unit, date[, start_of_week])",
    "Returns the requested calendar, time, or ISO week-date part as an integer.",
    2,
    3,
    "integer",
    _build_datepart,
)
reg(
    FUNCS,
    "DATENAME",
    "Date",
    "DATENAME(unit, date)",
    "Returns month and weekday names, or another date part as plain number text.",
    2,
    2,
    "string",
    _build_datename,
)
