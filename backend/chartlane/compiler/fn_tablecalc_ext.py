# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Extended table calculations with partition-edge bounds and aggregate-aware TOTAL."""
from typing import Callable, Dict, List, Tuple

from sqlglot import exp

from chartlane.compiler.funcdef import (
    TABLECALC,
    Ctx,
    FuncDef,
    lit,
    reg,
    sql_template,
)
from chartlane.compiler.fn_tablecalc import (
    _anonymous,
    _build_window_percentile,
    _descending,
    _order,
    _rank_window,
    _relative_frame,
    _spec,
    _whole_frame,
    _window,
    _window_aggregate,
    _window_pair,
)

FUNCS: Dict[str, FuncDef] = {}

_CATEGORY = "Table Calculation"
_UNSUPPORTED_BOUND = "unsupported window bound"


def _bound_window_kind(node: exp.Window) -> str:
    """Identify the FIRST()/LAST() window without walking into its clauses."""
    function = node.this
    if (
        isinstance(function, exp.Anonymous)
        and str(function.this).upper() == "ROW_NUMBER"
    ):
        return "first"
    if isinstance(function, exp.Count) and isinstance(function.this, exp.Star):
        return "last"
    raise ValueError(_UNSUPPORTED_BOUND)


def _fold_bound(node: exp.Expression, windows: List[str]) -> int:
    """Fold integer arithmetic, treating each window expression as zero."""
    if isinstance(node, exp.Paren):
        return _fold_bound(node.this, windows)

    if isinstance(node, exp.Window):
        windows.append(_bound_window_kind(node))
        return 0

    if isinstance(node, exp.Literal) and not node.is_string:
        try:
            return int(node.this)
        except (TypeError, ValueError):
            raise ValueError(_UNSUPPORTED_BOUND)

    if isinstance(node, exp.Neg):
        return -_fold_bound(node.this, windows)

    if isinstance(node, exp.Add):
        return _fold_bound(node.this, windows) + _fold_bound(
            node.expression, windows
        )

    if isinstance(node, exp.Sub):
        return _fold_bound(node.this, windows) - _fold_bound(
            node.expression, windows
        )

    raise ValueError(_UNSUPPORTED_BOUND)


def _bound(node: exp.Expression) -> Tuple[str, int]:
    """Classify a window bound as relative, FIRST()+k, or LAST()+k.

    FIRST() is represented as ``1 - ROW_NUMBER() OVER (...)`` and LAST() as
    ``COUNT(*) OVER (...) - 1``. Replacing their windows with zero therefore
    leaves intrinsic constants of 1 and -1 respectively. Removing those
    constants leaves just the user-supplied k.
    """
    windows: List[str] = []
    value = _fold_bound(node, windows)

    if not windows:
        return "rel", value
    if len(windows) != 1:
        raise ValueError(_UNSUPPORTED_BOUND)

    if windows[0] == "first":
        return "first", value - 1
    return "last", value + 1


def _frame_for(arguments: List[exp.Expression]) -> exp.WindowSpec:
    if not arguments:
        return _whole_frame()
    if len(arguments) != 2:
        raise ValueError("start and end must be supplied together")

    start_kind, start_offset = _bound(arguments[0])
    end_kind, end_offset = _bound(arguments[1])

    # A ROWS frame cannot express these absolute partition positions. The
    # supported absolute forms are FIRST() as the start and LAST() as the end.
    if start_kind == "last" or end_kind == "first":
        raise ValueError(_UNSUPPORTED_BOUND)
    if start_kind == "first" and start_offset != 0:
        raise ValueError(_UNSUPPORTED_BOUND)
    if end_kind == "last" and end_offset != 0:
        raise ValueError(_UNSUPPORTED_BOUND)

    if start_kind == "rel" and end_kind == "rel":
        return _relative_frame(start_offset, end_offset)

    frame = _relative_frame(
        start_offset if start_kind == "rel" else 0,
        end_offset if end_kind == "rel" else 0,
    )
    if start_kind == "first":
        frame.set("start", "UNBOUNDED")
        frame.set("start_side", "PRECEDING")
    if end_kind == "last":
        frame.set("end", "UNBOUNDED")
        frame.set("end_side", "FOLLOWING")
    return frame


def _extended_window(
    build: Callable[[List[exp.Expression], Ctx], exp.Expression],
    value_arg_count: int,
) -> Callable[[List[exp.Expression], Ctx], exp.Expression]:
    """Reuse an existing window factory and replace its frame when bounded."""

    def build_with_bounds(
        args: List[exp.Expression], ctx: Ctx
    ) -> exp.Expression:
        # Supplying only the value arguments makes the old factory construct
        # its usual whole-partition window without parsing the new bound forms.
        window = build(args[:value_arg_count], ctx)
        bounds = args[value_arg_count:]
        if bounds:
            window.set("spec", _frame_for(bounds))
        return window

    return build_with_bounds


def _build_lookup(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    kind, offset = _bound(args[1])

    if kind == "rel":
        function_name = "LAG" if offset < 0 else "LEAD"
        return _window(
            ctx,
            _anonymous(function_name, args[0], lit(abs(offset))),
        )

    if kind == "first":
        if offset < 0:
            raise ValueError(_UNSUPPORTED_BOUND)
        return _window(
            ctx,
            _anonymous("NTH_VALUE", args[0], lit(offset + 1)),
            order=_order(_spec(ctx).order_by),
            frame=_whole_frame(),
            use_window_order=False,
        )

    if offset > 0:
        raise ValueError(_UNSUPPORTED_BOUND)

    reversed_order = _order(
        [
            (column, not bool(desc))
            for column, desc in _spec(ctx).order_by
        ]
    )
    return _window(
        ctx,
        _anonymous("NTH_VALUE", args[0], lit(1 - offset)),
        order=reversed_order,
        frame=_whole_frame(),
        use_window_order=False,
    )


def _build_rank_percentile(
    args: List[exp.Expression], ctx: Ctx
) -> exp.Expression:
    value = args[0]
    # Unlike the other ranking functions, RANK_PERCENTILE defaults to ascending.
    descending = _descending(args) if len(args) > 1 else False
    ranked = _rank_window(ctx, "RANK", value, descending)
    nonnull_count = _window(
        ctx,
        exp.Count(this=value.copy()),
        use_window_order=False,
    )
    return sql_template(
        "CASE WHEN {0} IS NULL THEN NULL "
        "WHEN {1} <= 1 THEN 0.0 "
        "ELSE 1.0 * ({2} - 1) / ({1} - 1) END",
        value,
        nonnull_count,
        ranked,
    )


def _build_total(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
    aggregate_name = ""
    if ctx.arg_nodes:
        aggregate_name = str(
            getattr(ctx.arg_nodes[0], "name", "") or ""
        ).strip().upper()

    if aggregate_name == "MAX":
        aggregate = exp.Max(this=args[0].copy())
    elif aggregate_name == "MIN":
        aggregate = exp.Min(this=args[0].copy())
    else:
        # SUM and COUNT are summed over the per-row values. AVG and all other
        # expressions retain the historical row-weighted SUM behaviour.
        aggregate = exp.Sum(this=args[0].copy())

    return _window(
        ctx,
        aggregate,
        frame=_whole_frame(),
        use_window_order=False,
    )


def _add(name, syntax, description, min_args, max_args, ret, build):
    reg(
        FUNCS,
        name,
        _CATEGORY,
        syntax,
        description,
        min_args,
        max_args,
        ret,
        build,
        kind=TABLECALC,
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
        1,
        3,
        _ret,
        _extended_window(_window_aggregate(_factory), 1),
    )

_add(
    "WINDOW_PERCENTILE",
    "WINDOW_PERCENTILE(expression, percentile[, start, end])",
    "Returns the continuous percentile over the partition or a relative ROWS window.",
    2,
    4,
    "real",
    _extended_window(_build_window_percentile, 2),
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
        2,
        4,
        "real",
        _extended_window(_window_pair(_function_name), 2),
    )

_add(
    "LOOKUP",
    "LOOKUP(expression, offset)",
    "Returns the value at a row offset from the current row, or NULL when out of range.",
    2,
    2,
    "arg0",
    _build_lookup,
)

_add(
    "RANK_PERCENTILE",
    "RANK_PERCENTILE(expression[, 'asc'|'desc'])",
    "Returns the percentile rank from 0 through 1, excluding NULL values.",
    1,
    2,
    "real",
    _build_rank_percentile,
)

_add(
    "TOTAL",
    "TOTAL(expression)",
    "Returns the sum of expression over the whole partition.",
    1,
    1,
    "arg0",
    _build_total,
)
