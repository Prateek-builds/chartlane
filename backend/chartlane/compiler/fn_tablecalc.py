# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Table calculation functions evaluated over the result-layer window."""
from typing import Callable, Dict, List

from sqlglot import exp

from chartlane.compiler.funcdef import (
    TABLECALC,
    Ctx,
    FuncDef,
    lit,
    reg,
    sql_template,
)

from .fn_rank import (
    _build_rank_modified,
    _build_rank_percentile,
    _build_rank_unique,
    _descending,
    _rank_window,
    _simple_rank,
    _value_order,
)
from .tc_frames import (
    _anonymous,
    _frame_bound,
    _frame_for,
    _int_literal,
    _order,
    _relative_frame,
    _remaining_frame,
    _running_frame,
    _spec,
    _whole_frame,
    _window,
)

FUNCS: Dict[str, FuncDef] = {}

_CATEGORY = "Table Calculation"


def _running(
    factory: Callable[[exp.Expression], exp.Expression],
) -> Callable[[List[exp.Expression], Ctx], exp.Expression]:
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return _window(
            ctx,
            factory(args[0].copy()),
            frame=_running_frame(),
        )

    return build


def _window_aggregate(
    factory: Callable[[exp.Expression], exp.Expression],
) -> Callable[[List[exp.Expression], Ctx], exp.Expression]:
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return _window(
            ctx,
            factory(args[0].copy()),
            frame=_frame_for(args[1:]),
        )

    return build


def _window_pair(
    function_name: str,
) -> Callable[[List[exp.Expression], Ctx], exp.Expression]:
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        return _window(
            ctx,
            _anonymous(function_name, args[0], args[1]),
            frame=_frame_for(args[2:]),
        )

    return build


def _build_window_percentile(
    args: List[exp.Expression], ctx: Ctx
) -> exp.Expression:
    return _window(
        ctx,
        _anonymous("QUANTILE_CONT", args[0], args[1]),
        frame=_frame_for(args[2:]),
    )


def _build_lookup(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    offset = _int_literal(args[1], "offset")
    function_name = "LAG" if offset < 0 else "LEAD"
    return _window(
        ctx,
        _anonymous(function_name, args[0], lit(abs(offset))),
    )


def _build_index(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    # run_window supplies its value column even for zero-argument functions.
    return _window(ctx, _anonymous("ROW_NUMBER"))


def _build_first(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return sql_template("1 - {0}", _build_index(args, ctx))


def _build_last(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    remaining_including_current = _window(
        ctx,
        exp.Count(this=exp.Star()),
        frame=_remaining_frame(),
    )
    return sql_template("{0} - 1", remaining_including_current)


def _build_size(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return _window(
        ctx,
        exp.Count(this=exp.Star()),
        use_window_order=False,
    )


def _build_total(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    return _window(
        ctx,
        exp.Sum(this=args[0].copy()),
        frame=_whole_frame(),
    )


def _build_previous_value(
    args: List[exp.Expression], ctx: Ctx
) -> exp.Expression:
    return _window(ctx, _anonymous("LAG", args[0]))


def _add(name, syntax, description, min_args, max_args, ret, build):
    reg(
        FUNCS, name, _CATEGORY, syntax, description,
        min_args, max_args, ret, build, kind=TABLECALC,
    )


_RUNNING_DEFS = [
    (
        "RUNNING_SUM",
        "arg0",
        "Returns the cumulative sum from the start of the partition through the current row.",
        lambda value: exp.Sum(this=value),
    ),
    (
        "RUNNING_AVG",
        "real",
        "Returns the cumulative average from the start of the partition through the current row.",
        lambda value: exp.Avg(this=value),
    ),
    (
        "RUNNING_MIN",
        "arg0",
        "Returns the cumulative minimum from the start of the partition through the current row.",
        lambda value: exp.Min(this=value),
    ),
    (
        "RUNNING_MAX",
        "arg0",
        "Returns the cumulative maximum from the start of the partition through the current row.",
        lambda value: exp.Max(this=value),
    ),
    (
        "RUNNING_COUNT",
        "integer",
        "Returns the cumulative count of non-NULL values through the current row.",
        lambda value: exp.Count(this=value),
    ),
]

for _name, _ret, _description, _factory in _RUNNING_DEFS:
    _add(
        _name,
        "%s(expression)" % _name,
        _description,
        1, 1, _ret, _running(_factory),
    )


_WINDOW_DEFS = [
    (
        "WINDOW_SUM",
        "arg0",
        "Returns the sum over the partition or a relative ROWS window.",
        lambda value: exp.Sum(this=value),
    ),
    (
        "WINDOW_AVG",
        "real",
        "Returns the average over the partition or a relative ROWS window.",
        lambda value: exp.Avg(this=value),
    ),
    (
        "WINDOW_MIN",
        "arg0",
        "Returns the minimum over the partition or a relative ROWS window.",
        lambda value: exp.Min(this=value),
    ),
    (
        "WINDOW_MAX",
        "arg0",
        "Returns the maximum over the partition or a relative ROWS window.",
        lambda value: exp.Max(this=value),
    ),
    (
        "WINDOW_COUNT",
        "integer",
        "Returns the count of non-NULL values in the partition or relative ROWS window.",
        lambda value: exp.Count(this=value),
    ),
    (
        "WINDOW_MEDIAN",
        "real",
        "Returns the median over the partition or a relative ROWS window.",
        lambda value: _anonymous("MEDIAN", value),
    ),
    (
        "WINDOW_STDEV",
        "real",
        "Returns the sample standard deviation over the partition or relative ROWS window.",
        lambda value: _anonymous("STDDEV_SAMP", value),
    ),
    (
        "WINDOW_STDEVP",
        "real",
        "Returns the population standard deviation over the partition or relative ROWS window.",
        lambda value: _anonymous("STDDEV_POP", value),
    ),
    (
        "WINDOW_VAR",
        "real",
        "Returns the sample variance over the partition or a relative ROWS window.",
        lambda value: _anonymous("VAR_SAMP", value),
    ),
    (
        "WINDOW_VARP",
        "real",
        "Returns the population variance over the partition or relative ROWS window.",
        lambda value: _anonymous("VAR_POP", value),
    ),
]

for _name, _ret, _description, _factory in _WINDOW_DEFS:
    _add(
        _name,
        "%s(expression[, start, end])" % _name,
        _description,
        1, 3, _ret, _window_aggregate(_factory),
    )

_add(
    "WINDOW_PERCENTILE",
    "WINDOW_PERCENTILE(expression, percentile[, start, end])",
    "Returns the continuous percentile over the partition or a relative ROWS window.",
    2, 4, "real", _build_window_percentile,
)

for _name, _function_name, _description in [
    (
        "WINDOW_CORR",
        "CORR",
        "Returns the Pearson correlation of paired non-NULL values in the window.",
    ),
    (
        "WINDOW_COVAR",
        "COVAR_SAMP",
        "Returns the sample covariance of paired non-NULL values in the window.",
    ),
    (
        "WINDOW_COVARP",
        "COVAR_POP",
        "Returns the population covariance of paired non-NULL values in the window.",
    ),
]:
    _add(
        _name,
        "%s(x, y[, start, end])" % _name,
        _description,
        2, 4, "real", _window_pair(_function_name),
    )

_add(
    "LOOKUP",
    "LOOKUP(expression, offset)",
    "Returns the value at a row offset from the current row, or NULL when out of range.",
    2, 2, "arg0", _build_lookup,
)

_add(
    "RANK",
    "RANK(expression[, 'asc'|'desc'])",
    "Returns competition rank by value, default descending, with ties sharing the first rank.",
    1, 2, "integer", _simple_rank("RANK"),
)
_add(
    "RANK_DENSE",
    "RANK_DENSE(expression[, 'asc'|'desc'])",
    "Returns dense rank by value without gaps after ties.",
    1, 2, "integer", _simple_rank("DENSE_RANK"),
)
_add(
    "RANK_MODIFIED",
    "RANK_MODIFIED(expression[, 'asc'|'desc'])",
    "Returns modified competition rank, assigning tied rows their last shared rank.",
    1, 2, "integer", _build_rank_modified,
)
_add(
    "RANK_UNIQUE",
    "RANK_UNIQUE(expression[, 'asc'|'desc'])",
    "Returns a unique rank by value, breaking ties with the partition's row order.",
    1, 2, "integer", _build_rank_unique,
)
_add(
    "RANK_PERCENTILE",
    "RANK_PERCENTILE(expression[, 'asc'|'desc'])",
    "Returns the percentile rank from 0 through 1, excluding NULL values.",
    1, 2, "real", _build_rank_percentile,
)

_add(
    "INDEX",
    "INDEX()",
    "Returns the 1-based position of the current row in its partition.",
    0, 0, "integer", _build_index,
)
_add(
    "FIRST",
    "FIRST()",
    "Returns the negative zero-based distance from the first row of the partition.",
    0, 0, "integer", _build_first,
)
_add(
    "LAST",
    "LAST()",
    "Returns the number of rows remaining after the current row in the partition.",
    0, 0, "integer", _build_last,
)
_add(
    "SIZE",
    "SIZE()",
    "Returns the total number of rows in the current partition.",
    0, 0, "integer", _build_size,
)
_add(
    "TOTAL",
    "TOTAL(expression)",
    "Returns the sum of expression over the whole partition.",
    1, 1, "arg0", _build_total,
)
_add(
    "PREVIOUS_VALUE",
    "PREVIOUS_VALUE(expression)",
    "Returns the expression value from the preceding row, or NULL for the first row.",
    1, 1, "arg0", _build_previous_value,
)
