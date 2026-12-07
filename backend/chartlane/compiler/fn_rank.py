# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Rank builders for table calculations."""
from typing import Callable, List

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, sql_template
from chartlane.compiler.tc_frames import _anonymous, _spec, _window


def _descending(args: List[exp.Expression]) -> bool:
    if len(args) == 1:
        return True
    node = args[1]
    while isinstance(node, exp.Paren):
        node = node.this
    if not isinstance(node, exp.Literal):
        raise ValueError("Ranking direction must be 'asc' or 'desc'")
    direction = str(node.this).strip().lower()
    if direction not in ("asc", "desc"):
        raise ValueError("Ranking direction must be 'asc' or 'desc'")
    return direction == "desc"


def _value_order(
    ctx: Ctx,
    value: exp.Expression,
    descending: bool,
    ties_by_window_order: bool = False,
) -> exp.Order:
    # The explicit key puts NULLs after every ranked value on all dialects.
    # NULL rows therefore do not change the ranks of non-NULL rows.
    null_key = sql_template(
        "CASE WHEN {0} IS NULL THEN 1 ELSE 0 END", value
    )
    ordered = [
        exp.Ordered(this=null_key),
        exp.Ordered(this=value.copy(), desc=descending),
    ]
    if ties_by_window_order:
        ordered.extend(
            exp.Ordered(this=column.copy(), desc=bool(desc))
            for column, desc in _spec(ctx).order_by
        )
    return exp.Order(expressions=ordered)


def _rank_window(
    ctx: Ctx,
    function_name: str,
    value: exp.Expression,
    descending: bool,
    ties_by_window_order: bool = False,
) -> exp.Window:
    return _window(
        ctx,
        _anonymous(function_name),
        order=_value_order(
            ctx,
            value,
            descending,
            ties_by_window_order=ties_by_window_order,
        ),
        use_window_order=False,
    )


def _simple_rank(
    function_name: str,
) -> Callable[[List[exp.Expression], Ctx], exp.Expression]:
    def build(args: List[exp.Expression], ctx: Ctx) -> exp.Expression:
        value = args[0]
        ranked = _rank_window(
            ctx, function_name, value, _descending(args)
        )
        return sql_template(
            "CASE WHEN {0} IS NULL THEN NULL ELSE {1} END",
            value,
            ranked,
        )

    return build


def _build_rank_modified(
    args: List[exp.Expression], ctx: Ctx
) -> exp.Expression:
    value = args[0]
    ranked = _rank_window(ctx, "RANK", value, _descending(args))
    peer_partition = [
        column.copy() for column in _spec(ctx).partition_by
    ] + [value.copy()]
    peer_count = _window(
        ctx,
        exp.Count(this=exp.Star()),
        partition_by=peer_partition,
        use_window_order=False,
    )
    return sql_template(
        "CASE WHEN {0} IS NULL THEN NULL ELSE {1} + {2} - 1 END",
        value,
        ranked,
        peer_count,
    )


def _build_rank_unique(
    args: List[exp.Expression], ctx: Ctx
) -> exp.Expression:
    value = args[0]
    numbered = _rank_window(
        ctx,
        "ROW_NUMBER",
        value,
        _descending(args),
        ties_by_window_order=True,
    )
    return sql_template(
        "CASE WHEN {0} IS NULL THEN NULL ELSE {1} END",
        value,
        numbered,
    )


def _build_rank_percentile(
    args: List[exp.Expression], ctx: Ctx
) -> exp.Expression:
    value = args[0]
    ranked = _rank_window(ctx, "RANK", value, _descending(args))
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
