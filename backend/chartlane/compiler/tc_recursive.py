# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Recursive evaluation of table calculations that use PREVIOUS_VALUE.

PREVIOUS_VALUE(init) is the value of the whole calculation in the previous row of the partition (init in the first row),
so the formula is a recurrence. The planner marks such plans `recursive`; this module builds one DuckDB query per plan:

    WITH RECURSIVE b AS (rows numbered per partition, window sub-expressions of the formula lifted into columns),
         r AS (first row: formula with PREVIOUS_VALUE := its init expression
               UNION ALL next row of the same partition: formula with PREVIOUS_VALUE := the previous row's value)
    SELECT row number, value FROM r
"""
from typing import List, Sequence

from sqlglot import exp

MARKER = "__TC_PV"


def _is_marker(node) -> bool:
    return isinstance(node, exp.Anonymous) and str(node.this).upper() == MARKER


def _fill(formula: exp.Expression, previous) -> exp.Expression:
    """Copy of the formula with every marker replaced (previous = None: by its own init expression)."""

    def swap(node):
        if _is_marker(node):
            return node.expressions[0].copy() if previous is None else previous.copy()
        return node

    return formula.copy().transform(swap)


def recursive_query(plan, column_names: Sequence[str]) -> str:
    """DuckDB SQL returning (__ord, value) for one recursive TCPlan over the table `res`."""
    lifted: List[exp.Expression] = []

    def lift(node):
        if isinstance(node, exp.Window):
            name = "__w%d" % len(lifted)
            lifted.append(exp.alias_(node.copy(), name))
            return exp.column(name)
        return node

    formula = plan.window_expr.copy().transform(lift)
    keys = [column.copy() for column in plan.partition_by]
    order = [exp.Ordered(this=column.copy(), desc=bool(desc)) for column, desc in plan.order_by]
    order.append(exp.Ordered(this=exp.column("__ord", table="res")))
    numbered = exp.Window(
        this=exp.Anonymous(this="ROW_NUMBER"),
        partition_by=[key.copy() for key in keys],
        order=exp.Order(expressions=order),
    )
    base = exp.select(exp.Column(this=exp.Star(), table=exp.to_identifier("res")), exp.alias_(numbered, "__b_i"), *[w.copy() for w in lifted]).from_("res")

    def cast(expression):
        if plan.type in ("integer", "real"):
            return exp.Cast(this=expression, to=exp.DataType.build("DOUBLE"))
        return expression

    first_value = cast(_fill(formula, None))
    step_value = cast(_fill(formula, exp.column("__r_v", table="r")))
    key_aliases = ["__r_p%d" % index for index in range(len(keys))]

    def projection(value, rows_from):
        parts = [
            exp.alias_(exp.column("__ord", table="b"), "__r_ord"),
            exp.alias_(exp.column("__b_i", table="b"), "__r_i"),
        ]
        parts += [exp.alias_(key.copy(), alias) for key, alias in zip(keys, key_aliases)]
        parts.append(exp.alias_(value, "__r_v"))
        return parts

    anchor = exp.select(*projection(first_value, "b")).from_("b").where("b.__b_i = 1")
    join_on = "b.__b_i = r.__r_i + 1"
    for key, alias in zip(keys, key_aliases):
        join_on += " AND (%s IS NOT DISTINCT FROM r.%s)" % (key.sql(dialect="duckdb"), alias)
    step = exp.select(*projection(step_value, "b")).from_("r").join("b", on=join_on)
    recursive = exp.Union(this=anchor, expression=step, distinct=False)

    query = exp.select("__r_ord", "__r_v").from_("r")
    query = query.with_("b", as_=base).with_("r", as_=recursive, recursive=True)
    return query.sql(dialect="duckdb")
