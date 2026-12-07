# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Aggregate pill SQL and result metadata."""

from dataclasses import replace
from typing import Any, Dict, Optional

from sqlglot import exp

from .errors import FormulaError
from .funcdef import Ctx
from .pill_common import PillInfo, _NUMERIC_TYPES, _display_name, _known_type
from .translate import Typed


_AGGREGATES = {"SUM", "AVG", "MIN", "MAX", "COUNT", "COUNTD", "MEDIAN", "ATTR", "STDEV", "STDEVP", "VAR", "VARP"}


def _aggregate_sql(agg: str, inner: exp.Expression, ctx: Optional[Ctx] = None, base_type: str = "unknown") -> exp.Expression:
    from .registry import get as get_function

    if ctx is not None and ctx.row_level and not agg.startswith("PERCENTILE:"):
        # Aggregate Measures off: every record is its own mark, so an aggregation is that record's own value
        null = exp.Is(this=inner.copy(), expression=exp.Null())
        if agg in ("COUNT", "COUNTD"):
            return exp.Case(ifs=[exp.If(this=null, true=exp.Literal.number(0))], default=exp.Literal.number(1))
        if agg in ("STDEV", "VAR"):
            return exp.Cast(this=exp.Null(), to=exp.DataType.build("DOUBLE"))
        if agg in ("STDEVP", "VARP"):
            return exp.Case(ifs=[exp.If(this=null, true=exp.Null())], default=exp.Literal.number(0))
        return inner.copy()
    if agg.startswith("PERCENTILE:"):
        p = float(agg.split(":", 1)[1])
        p = p / 100 if p > 1 else p
        return get_function("PERCENTILE").build([inner, exp.Literal.number(p)], ctx or Ctx())
    if agg == "ATTR":
        # the same '*' rule as the ATTR() function (strings give '*' for several values, other types NULL)
        context = replace(ctx or Ctx(), arg_types=[base_type])
        return get_function("ATTR").build([inner], context)
    if agg == "SUM":
        return exp.Sum(this=inner)
    if agg == "AVG":
        return exp.Avg(this=inner)
    if agg == "MIN":
        return exp.Min(this=inner)
    if agg == "MAX":
        return exp.Max(this=inner)
    if agg == "COUNT":
        return exp.Count(this=inner)
    if agg == "COUNTD":
        return exp.Count(this=exp.Distinct(expressions=[inner]))
    if agg == "MEDIAN":
        return exp.Anonymous(this="MEDIAN", expressions=[inner])
    if agg == "STDEV":
        return exp.Stddev(this=inner)
    if agg == "STDEVP":
        return exp.StddevPop(this=inner)
    if agg == "VAR":
        return exp.Variance(this=inner)
    if agg == "VARP":
        return exp.VariancePop(this=inner)
    raise FormulaError("Unsupported aggregation {}".format(agg), 0)


def _aggregate_info(
    pill: Dict[str, Any],
    shelf: str,
    field: str,
    alias: Any,
    discrete: bool,
    agg: str,
    typed: Typed,
    ctx: Optional[Ctx] = None,
) -> PillInfo:
    base_type = typed.type
    if (
        (agg in {"SUM", "AVG", "MEDIAN", "STDEV", "STDEVP", "VAR", "VARP"} or agg.startswith("PERCENTILE:"))
        and base_type not in _NUMERIC_TYPES
    ):
        raise FormulaError("{} requires a numeric field".format(agg), 0)

    if agg in {"COUNT", "COUNTD"}:
        result_type = "integer"
    elif agg == "SUM":
        result_type = "integer" if base_type == "integer" else "real"
    elif agg in {"AVG", "MEDIAN", "STDEV", "STDEVP", "VAR", "VARP"} or agg.startswith("PERCENTILE:"):
        result_type = "real"
    elif agg == "ATTR":
        result_type = "string" if base_type == "string" else _known_type(base_type, "real")
    else:
        result_type = _known_type(base_type, "real")

    return PillInfo(
        pill=pill,
        shelf=shelf,
        name=_display_name(alias, "{}({})".format(agg, field)),
        field=field,
        type=result_type,
        role="measure",
        discrete=discrete,
        agg=agg,
        kind="measure",
        sql=_aggregate_sql(agg, typed.sql, ctx, base_type),
    )
