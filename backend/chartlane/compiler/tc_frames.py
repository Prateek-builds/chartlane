# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Window and frame helpers for table calculations."""
from typing import List, Optional, Sequence, Tuple

from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, WindowSpec, lit


def _spec(ctx: Ctx) -> WindowSpec:
    return ctx.window or WindowSpec()


def _order(
    pairs: Sequence[Tuple[exp.Expression, bool]],
) -> Optional[exp.Order]:
    ordered = [
        exp.Ordered(this=column.copy(), desc=bool(desc))
        for column, desc in pairs
    ]
    return exp.Order(expressions=ordered) if ordered else None


def _window(
    ctx: Ctx,
    this: exp.Expression,
    order: Optional[exp.Order] = None,
    frame: Optional[exp.WindowSpec] = None,
    partition_by: Optional[List[exp.Expression]] = None,
    use_window_order: bool = True,
) -> exp.Window:
    spec = _spec(ctx)
    partitions = spec.partition_by if partition_by is None else partition_by
    if order is None and use_window_order:
        order = _order(spec.order_by)

    kwargs = {
        "this": this,
        "partition_by": [column.copy() for column in partitions],
    }
    if order is not None:
        # sqlglot's Window expression stores its ORDER BY clause under "order".
        kwargs["order"] = order
    if frame is not None:
        if spec.peers and str(frame.args.get("kind")).upper() == "ROWS" and all(
            str(frame.args.get(key)).upper() in ("UNBOUNDED", "CURRENT ROW") for key in ("start", "end")
        ):
            frame = frame.copy()
            frame.set("kind", "RANGE")   # tied rows (same atLevel group) see the whole group
        kwargs["spec"] = frame
    return exp.Window(**kwargs)


def _running_frame() -> exp.WindowSpec:
    return exp.WindowSpec(
        kind="ROWS",
        start="UNBOUNDED",
        start_side="PRECEDING",
        end="CURRENT ROW",
    )


def _whole_frame() -> exp.WindowSpec:
    return exp.WindowSpec(
        kind="ROWS",
        start="UNBOUNDED",
        start_side="PRECEDING",
        end="UNBOUNDED",
        end_side="FOLLOWING",
    )


def _remaining_frame() -> exp.WindowSpec:
    return exp.WindowSpec(
        kind="ROWS",
        start="CURRENT ROW",
        end="UNBOUNDED",
        end_side="FOLLOWING",
    )


def _int_literal(node: exp.Expression, label: str) -> int:
    sign = 1
    while True:
        if isinstance(node, exp.Paren):
            node = node.this
        elif isinstance(node, exp.Neg):
            sign *= -1
            node = node.this
        else:
            break

    if not isinstance(node, exp.Literal) or node.is_string:
        raise ValueError("%s must be an integer literal" % label)
    try:
        value = int(node.this)
    except (TypeError, ValueError):
        raise ValueError("%s must be an integer literal" % label)
    return sign * value


def _frame_bound(offset: int) -> Tuple[object, Optional[str]]:
    if offset == 0:
        return "CURRENT ROW", None
    side = "PRECEDING" if offset < 0 else "FOLLOWING"
    return lit(abs(offset)), side


def _relative_frame(start: int, end: int) -> exp.WindowSpec:
    start_value, start_side = _frame_bound(start)
    end_value, end_side = _frame_bound(end)
    kwargs = {
        "kind": "ROWS",
        "start": start_value,
        "end": end_value,
    }
    if start_side is not None:
        kwargs["start_side"] = start_side
    if end_side is not None:
        kwargs["end_side"] = end_side
    return exp.WindowSpec(**kwargs)


def _frame_for(arguments: List[exp.Expression]) -> exp.WindowSpec:
    if not arguments:
        return _whole_frame()
    if len(arguments) != 2:
        raise ValueError("start and end must be supplied together")
    start = _int_literal(arguments[0], "start")
    end = _int_literal(arguments[1], "end")
    return _relative_frame(start, end)


def _anonymous(name: str, *args: exp.Expression) -> exp.Anonymous:
    return exp.Anonymous(
        this=name,
        expressions=[arg.copy() for arg in args],
    )
