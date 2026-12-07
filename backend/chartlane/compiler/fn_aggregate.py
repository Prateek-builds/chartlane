# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Aggregate functions for ChartLane calculations."""
from typing import Callable, Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import AGGREGATE, Ctx, FuncDef, reg, sql_template

FUNCS: Dict[str, FuncDef] = {}

BuildFn = Callable[[List[exp.Expression], Ctx], exp.Expression]


def _unary(template: str) -> BuildFn:
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return sql_template(template, args[0])

    return build


def _binary(template: str) -> BuildFn:
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return sql_template(template, args[0], args[1])

    return build


def _build_min(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if len(args) == 2:
        # The translator always supplies argument types. Preserve the native
        # scalar behavior for legacy, untyped direct-build callers; typed
        # calculation calls must propagate NULL from either argument.
        if not ctx.arg_types:
            return sql_template("LEAST({0}, {1})", args[0], args[1])
        # DuckDB's LEAST ignores NULL arguments, so an explicit CASE is needed.
        return sql_template(
            "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL "
            "ELSE LEAST({0}, {1}) END",
            args[0],
            args[1],
        )
    return sql_template("MIN({0})", args[0])


def _build_max(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    if len(args) == 2:
        # See _build_min for the legacy untyped direct-build compatibility path.
        if not ctx.arg_types:
            return sql_template("GREATEST({0}, {1})", args[0], args[1])
        # DuckDB's GREATEST ignores NULL arguments, so an explicit CASE is needed.
        return sql_template(
            "CASE WHEN {0} IS NULL OR {1} IS NULL THEN NULL "
            "ELSE GREATEST({0}, {1}) END",
            args[0],
            args[1],
        )
    return sql_template("MAX({0})", args[0])


def _build_attr(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    # MIN and MAX ignore NULLs. Check MIN for NULL first so an all-NULL group
    # returns NULL rather than taking the mixed-value branch. String ATTR uses
    # '*' for mixed values; numeric, date, and other types use NULL.
    fallback = (
        exp.Literal.string("*")
        if ctx.arg_types and ctx.arg_types[0] == "string"
        else exp.Null()
    )
    return sql_template(
        "CASE WHEN MIN({0}) IS NULL THEN NULL "
        "WHEN MIN({0}) = MAX({0}) THEN MIN({0}) "
        "ELSE {1} END",
        args[0],
        fallback,
    )


def _build_corr(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    # DuckDB returns NaN for CORR with only one complete pair. Correlation is
    # undefined in that case, so expose NULL consistently with the calculation
    # language rather than allowing NaN to leak into query results.
    return sql_template(
        "CASE WHEN COUNT(CASE WHEN {0} IS NOT NULL AND {1} IS NOT NULL "
        "THEN 1 END) < 2 THEN NULL ELSE CORR({0}, {1}) END",
        args[0],
        args[1],
    )


def _percentile_cont(
    value: exp.Expression, fraction: exp.Expression
) -> exp.Expression:
    """Build standard ordered-set SQL without parenthesizing the fraction.

    DuckDB's sqlglot generator converts this to QUANTILE_CONT(value, fraction),
    while other dialects can retain PERCENTILE_CONT ... WITHIN GROUP.
    """
    return exp.WithinGroup(
        this=exp.PercentileCont(this=fraction.copy()),
        expression=exp.Order(
            expressions=[exp.Ordered(this=value.copy())]
        ),
    )


def _build_median(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return _percentile_cont(args[0], exp.Literal.number(0.5))


def _build_percentile(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return _percentile_cont(args[0], args[1])


reg(
    FUNCS,
    "SUM",
    "Aggregate",
    "SUM(expression)",
    "Returns the sum of all non-NULL values, or NULL when there are none.",
    1,
    1,
    "arg0",
    _unary("SUM({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "AVG",
    "Aggregate",
    "AVG(expression)",
    "Returns the arithmetic mean of all non-NULL values.",
    1,
    1,
    "real",
    _unary("AVG({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "MIN",
    "Aggregate",
    "MIN(expression) or MIN(expression1, expression2)",
    "Returns the minimum non-NULL value, or the smaller of two scalar expressions.",
    1,
    2,
    "arg0",
    _build_min,
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "MAX",
    "Aggregate",
    "MAX(expression) or MAX(expression1, expression2)",
    "Returns the maximum non-NULL value, or the larger of two scalar expressions.",
    1,
    2,
    "arg0",
    _build_max,
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "COUNT",
    "Aggregate",
    "COUNT(expression)",
    "Counts the rows for which the expression is not NULL.",
    1,
    1,
    "integer",
    _unary("COUNT({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "COUNTD",
    "Aggregate",
    "COUNTD(expression)",
    "Counts the distinct non-NULL values of the expression.",
    1,
    1,
    "integer",
    _unary("COUNT(DISTINCT {0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "MEDIAN",
    "Aggregate",
    "MEDIAN(expression)",
    "Returns the median, or 50th continuous percentile, of non-NULL values.",
    1,
    1,
    "real",
    _build_median,
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "ATTR",
    "Aggregate",
    "ATTR(expression)",
    "Returns the value when all non-NULL values agree; otherwise returns '*' for strings and NULL for other types.",
    1,
    1,
    "arg0",
    _build_attr,
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "STDEV",
    "Aggregate",
    "STDEV(expression)",
    "Returns the sample standard deviation of non-NULL values.",
    1,
    1,
    "real",
    _unary("STDDEV_SAMP({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "STDEVP",
    "Aggregate",
    "STDEVP(expression)",
    "Returns the population standard deviation of non-NULL values.",
    1,
    1,
    "real",
    _unary("STDDEV_POP({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "VAR",
    "Aggregate",
    "VAR(expression)",
    "Returns the sample variance of non-NULL values.",
    1,
    1,
    "real",
    _unary("VAR_SAMP({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "VARP",
    "Aggregate",
    "VARP(expression)",
    "Returns the population variance of non-NULL values.",
    1,
    1,
    "real",
    _unary("VAR_POP({0})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "PERCENTILE",
    "Aggregate",
    "PERCENTILE(expression, percentile)",
    "Returns the continuous percentile for a fraction from 0 through 1, ignoring NULLs.",
    2,
    2,
    "real",
    _build_percentile,
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "CORR",
    "Aggregate",
    "CORR(expression1, expression2)",
    "Returns the Pearson correlation coefficient over complete pairs, or NULL with fewer than two pairs.",
    2,
    2,
    "real",
    _build_corr,
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "COVAR",
    "Aggregate",
    "COVAR(expression1, expression2)",
    "Returns the sample covariance, ignoring rows with a NULL in either argument.",
    2,
    2,
    "real",
    _binary("COVAR_SAMP({0}, {1})"),
    kind=AGGREGATE,
)
reg(
    FUNCS,
    "COVARP",
    "Aggregate",
    "COVARP(expression1, expression2)",
    "Returns the population covariance, ignoring rows with a NULL in either argument.",
    2,
    2,
    "real",
    _binary("COVAR_POP({0}, {1})"),
    kind=AGGREGATE,
)
