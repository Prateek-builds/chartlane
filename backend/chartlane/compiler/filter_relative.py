# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compile relative date filters into conditions."""

from typing import Any

from sqlglot import exp

from .errors import FormulaError
from .filters import _require_sql
from .funcdef import lit


_DATE_TYPES = {"date", "datetime"}
_RELATIVE_UNITS = {"day", "week", "month", "quarter", "year"}


def _integer(value: Any, label: str, minimum: int) -> int:
    if isinstance(value, bool):
        raise FormulaError("{} must be an integer".format(label), 0)
    try:
        result = int(value)
    except (TypeError, ValueError, OverflowError):
        raise FormulaError("{} must be an integer".format(label), 0)
    if not isinstance(value, str) and value != result:
        raise FormulaError("{} must be an integer".format(label), 0)
    if result < minimum:
        raise FormulaError(
            "{} must be at least {}".format(label, minimum), 0
        )
    return result


def _interval(amount: int, unit: str) -> exp.Expression:
    return exp.Interval(
        this=exp.Literal.number(amount),
        unit=exp.Var(this=unit.upper()),
    )


def _date_trunc(unit: str, anchor: exp.Expression) -> exp.Expression:
    return exp.Anonymous(
        this="DATE_TRUNC",
        expressions=[exp.Literal.string(unit), anchor.copy()],
    )


def _relative_date_condition(
    info, specification: dict
) -> exp.Expression:
    relative = specification.get("relative") or {}
    unit = str(relative.get("unit") or "").lower()
    if unit not in _RELATIVE_UNITS:
        raise FormulaError(
            "Unsupported relative-date unit '{}'".format(unit), 0
        )
    if info.type not in _DATE_TYPES:
        raise FormulaError(
            "Relative-date filters require a date or datetime field", 0
        )

    to_date = bool(relative.get("toDate", False))
    next_n = relative.get("next")
    last = _integer(relative.get("last", 1), "Relative-date last", 1) if (next_n in (None, 0) or "last" in relative) else 0
    next_n = _integer(next_n, "Relative-date next", 0) if next_n is not None else 0
    include_current = bool(relative.get("includeCurrent", False))
    anchor_value = relative.get("anchor", "today")
    if isinstance(anchor_value, str) and anchor_value.casefold() == "today":
        anchor: exp.Expression = exp.CurrentDate()
    elif isinstance(anchor_value, str):
        anchor = exp.Cast(
            this=exp.Literal.string(anchor_value),
            to=exp.DataType.build("DATE"),
        )
    else:
        anchor = lit(anchor_value)

    field_sql = _require_sql(info)
    start = _date_trunc(unit, anchor)
    if to_date:
        # the current period (and `last - 1` periods before it) up to and including the anchor day
        lower = exp.Sub(this=start, expression=_interval(max(last, 1) - 1, unit))
        upper = exp.Add(this=exp.Cast(this=anchor.copy(), to=exp.DataType.build("DATE")), expression=_interval(1, "day"))
    elif next_n and not last:
        # the next N periods after the current one (the current one too with includeCurrent)
        lower = start if include_current else exp.Add(this=start, expression=_interval(1, unit))
        upper = exp.Add(this=_date_trunc(unit, anchor), expression=_interval(next_n + 1, unit))
    else:
        if include_current:
            lower = exp.Sub(this=start, expression=_interval(last - 1, unit))
            upper = exp.Add(this=_date_trunc(unit, anchor), expression=_interval(1 + next_n, unit))
        else:
            lower = exp.Sub(this=start, expression=_interval(last, unit))
            upper = _date_trunc(unit, anchor) if not next_n else exp.Add(this=_date_trunc(unit, anchor), expression=_interval(1 + next_n, unit))

    return exp.And(
        this=exp.GTE(this=field_sql.copy(), expression=lower),
        expression=exp.LT(this=field_sql.copy(), expression=upper),
    )
