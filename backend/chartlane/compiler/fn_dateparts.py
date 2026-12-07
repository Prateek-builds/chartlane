# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Short date-part functions implemented with portable sqlglot expressions."""
from typing import Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, FuncDef, reg

FUNCS: Dict[str, FuncDef] = {}


def _extract(part: str, target: str):
    """Build a typed EXTRACT node; SQL NULL propagates through the extraction."""

    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        value = exp.Cast(
            this=args[0],
            to=exp.DataType.build(target),
        )
        return exp.Extract(this=exp.var(part), expression=value)

    return build


def _datepart_delegate(unit: str):
    """Delegate calendar-week and ISO week-date calculations to DATEPART."""

    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        from chartlane.compiler import registry

        return registry.get("DATEPART").build(
            [exp.Literal.string(unit), args[0]],
            ctx,
        )

    return build


for _name, _part, _target, _value_name, _description in (
    ("YEAR", "YEAR", "DATE", "date", "Returns the four-digit year."),
    ("MONTH", "MONTH", "DATE", "date", "Returns the month number from 1 to 12."),
    ("DAY", "DAY", "DATE", "date", "Returns the day of the month."),
    ("QUARTER", "QUARTER", "DATE", "date", "Returns the calendar quarter from 1 to 4."),
    ("HOUR", "HOUR", "TIMESTAMP", "datetime", "Returns the hour from 0 to 23."),
    ("MINUTE", "MINUTE", "TIMESTAMP", "datetime", "Returns the minute from 0 to 59."),
    ("SECOND", "SECOND", "TIMESTAMP", "datetime", "Returns the second from 0 to 59."),
):
    reg(
        FUNCS,
        _name,
        "Date",
        "%s(%s)" % (_name, _value_name),
        _description,
        1,
        1,
        "integer",
        _extract(_part, _target),
    )


for _name, _unit, _description in (
    ("WEEK", "week", "Returns the week number using the configured start of the week."),
    ("ISOYEAR", "iso-year", "Returns the ISO week-numbering year."),
    # ISOQUARTER is a legacy shortcut for the calendar quarter. DATEPART's
    # iso-quarter unit instead describes the quarter of the ISO week-date year.
    ("ISOQUARTER", "quarter", "Returns the calendar quarter from 1 to 4."),
    ("ISOWEEK", "iso-week", "Returns the ISO week number from 1 to 53."),
    ("ISOWEEKDAY", "iso-weekday", "Returns the ISO weekday, Monday=1 through Sunday=7."),
):
    reg(
        FUNCS,
        _name,
        "Date",
        "%s(date)" % _name,
        _description,
        1,
        1,
        "integer",
        _datepart_delegate(_unit),
    )
