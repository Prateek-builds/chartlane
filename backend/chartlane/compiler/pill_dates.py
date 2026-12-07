# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Date part pills."""

from typing import Any, Dict, Optional

from sqlglot import exp

from .errors import FormulaError
from .funcdef import Ctx
from .pill_common import PillInfo, _DATE_TYPES, _display_name
from .translate import Typed


_DATE_PARTS = {
    "iso-year",
    "iso-quarter",
    "iso-week",
    "iso-weekday",
    "monthyear",
    "year",
    "quarter",
    "month",
    "day",
    "week",
    "weekday",
    "hour",
    "minute",
    "second",
    "dayofyear",
}
_TRUNC_PARTS = {"year", "quarter", "month", "week", "day", "hour", "minute", "second"}
_TIME_PARTS = {"hour", "minute", "second"}


def _date_info(
    pill: Dict[str, Any],
    shelf: str,
    field: str,
    alias: Any,
    discrete: bool,
    typed: Typed,
    ctx: Optional[Ctx] = None,
) -> PillInfo:
    if typed.type not in _DATE_TYPES:
        raise FormulaError("Date parts require a date or datetime field", 0)

    specification = pill.get("date") or {}
    part = str(specification.get("part") or "").lower()
    mode = str(specification.get("mode") or "part").lower()
    if part not in _DATE_PARTS:
        raise FormulaError("Unsupported date part '{}'".format(part), 0)

    # Tableau's own semantics (week start, week 1, ISO parts, fiscal year) come from the DATEPART / DATETRUNC builders
    from .registry import get as get_function

    from .date_meta import field_date_ctx

    context = field_date_ctx(ctx or Ctx(), field)     # the field's own fiscal year / week start (Default Properties)
    if mode == "part":
        if part == "monthyear":
            raise FormulaError("Month/Year is a truncation, not a part", 0)
        sql = get_function("DATEPART").build([exp.Literal.string(part), typed.sql], context)
        result_type = "integer"
    elif mode == "trunc":
        unit = "month" if part == "monthyear" else part
        if unit not in _TRUNC_PARTS:
            raise FormulaError(
                "Unsupported date truncation '{}'".format(part), 0
            )
        sql = get_function("DATETRUNC").build([exp.Literal.string(unit), typed.sql], context)
        result_type = (
            "datetime"
            if typed.type == "datetime" or unit in _TIME_PARTS
            else "date"
        )
    else:
        raise FormulaError("Unsupported date mode '{}'".format(mode), 0)

    return PillInfo(
        pill=pill,
        shelf=shelf,
        name=_display_name(alias, "{}({})".format(part.upper(), field)),
        field=field,
        type=result_type,
        role="dimension",
        discrete=discrete,
        agg="NONE",
        kind="dim",
        sql=sql,
        date_part=part,
    )
