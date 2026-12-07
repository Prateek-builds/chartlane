# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Planning and execution of table calculations over aggregated results."""

import datetime
import decimal
import numbers
from dataclasses import dataclass, field, replace
from typing import Dict, List, Optional, Sequence, Tuple

import duckdb
from sqlglot import exp

from chartlane.compiler.funcdef import Ctx, WindowSpec
from chartlane.compiler.translate import translate_formula


@dataclass
class TCPlan:
    """A result-layer expression and the aggregates it needs from the base query."""

    out_key: str
    hidden: List[Tuple[str, exp.Expression]]
    window_expr: exp.Expression
    type: str
    stage1: List[Tuple[str, exp.Expression]] = field(default_factory=list)   # nested table calcs, computed first (inner before outer)
    recursive: bool = False          # the formula uses PREVIOUS_VALUE: evaluated by tc_recursive (recursive CTE per partition)
    partition_by: List[exp.Expression] = field(default_factory=list)
    order_by: List[Tuple[exp.Expression, bool]] = field(default_factory=list)


def _result_column(key: str) -> exp.Expression:
    """Reference a result column without allowing its key to change SQL parsing."""
    return exp.Column(this=exp.Identifier(this=str(key), quoted=True))


def _dimension_key(field_name: str, dim_keys: Dict[str, str]) -> str:
    if field_name in dim_keys:
        return dim_keys[field_name]

    if field_name in dim_keys.values():   # an already resolved result-column key
        return field_name

    folded = str(field_name).casefold()
    for name, key in dim_keys.items():
        if str(name).casefold() == folded:
            return key

    raise ValueError(
        "computeUsing field [{}] is not a dimension in the view".format(
            field_name
        )
    )


def _build_window_spec(
    compute_using: str,
    fields: Sequence[str],
    col_dims: Sequence[str],
    row_dims: Sequence[str],
    dim_keys: Dict[str, str],
    restart_every: Optional[str] = None,
    at_level: Optional[str] = None,
) -> WindowSpec:
    columns = list(col_dims or [])
    rows = list(row_dims or [])
    all_dims = columns + rows
    mode = str(compute_using or "table_across").strip().lower()
    dim_keys = dim_keys or {}

    if mode in ("table_across", "pane_across"):
        order_keys = columns
        partition_keys = rows
    elif mode in ("table_down", "pane_down"):
        order_keys = rows
        partition_keys = columns
    elif mode == "table_across_then_down":
        # across each row first (Cat within Grp), then down: order by the row dimensions, then the column dimensions
        order_keys = rows + columns
        partition_keys = []
    elif mode == "table_down_then_across":
        order_keys = columns + rows
        partition_keys = []
    elif mode == "cell":
        order_keys = []
        partition_keys = all_dims
    elif mode == "fields":
        order_keys = []
        seen = set()
        for field_name in fields or []:
            key = _dimension_key(field_name, dim_keys)
            if key not in seen:
                seen.add(key)
                order_keys.append(key)
        partition_keys = [key for key in all_dims if key not in seen]
    else:
        raise ValueError("Unknown computeUsing mode {}".format(compute_using))

    peers = False
    if at_level not in (None, "", "deepest"):
        # compute at the level of this addressed field: finer addressed dimensions share the result of their group
        level_key = _dimension_key(at_level, dim_keys)
        if level_key not in order_keys:
            raise ValueError("atLevel field [{}] is not one of the addressed dimensions".format(at_level))
        order_keys = order_keys[: order_keys.index(level_key) + 1]
        peers = True
    if restart_every:
        # restart the calculation whenever the named field, or any dimension before it, changes
        restart_key = _dimension_key(restart_every, dim_keys)
        ordered = rows + columns
        if restart_key not in ordered:
            raise ValueError("restartEvery field [{}] is not a dimension in the view".format(restart_every))
        for key in ordered[: ordered.index(restart_key) + 1]:
            if key not in partition_keys:
                partition_keys.append(key)
        order_keys = [key for key in order_keys if key not in partition_keys]

    return WindowSpec(
        partition_by=[_result_column(key) for key in partition_keys],
        order_by=[(_result_column(key), False) for key in order_keys],
        peers=peers,
    )


def _hidden_prefix(out_key: str) -> str:
    text = str(out_key)
    safe = "".join(
        character if character.isalnum() or character == "_" else "_"
        for character in text
    )
    if not safe:
        safe = "tc"
    return safe if safe.startswith("__") else "__" + safe


def plan_table_calc(
    formula: str,
    ctx: Ctx,
    out_key: str,
    compute_using: str,
    fields: Sequence[str],
    col_dims: Sequence[str],
    row_dims: Sequence[str],
    dim_keys: Dict[str, str],
    restart_every: Optional[str] = None,
    at_level: Optional[str] = None,
) -> TCPlan:
    """Compile a formula into a window expression over result columns.

    Aggregate functions in the formula belong to the base aggregate query. The
    hook replaces them with hidden result-column references while retaining
    their original SQL for the caller to add to that query.
    """
    window = _build_window_spec(
        compute_using, fields, col_dims, row_dims, dim_keys, restart_every, at_level
    )
    hidden: List[Tuple[str, exp.Expression]] = []
    hidden_by_sql: Dict[str, str] = {}
    prefix = _hidden_prefix(out_key)
    dialect = ctx.dialect or "duckdb"

    def agg_hook(typed) -> exp.Expression:
        aggregate_sql = typed.sql
        key = aggregate_sql.sql(dialect=dialect)
        existing = hidden_by_sql.get(key)
        if existing is not None:
            return exp.column(existing)

        name = "{}_{}".format(prefix, len(hidden))
        hidden_by_sql[key] = name
        hidden.append((name, aggregate_sql.copy()))
        return exp.column(name)

    result_ctx = replace(ctx, window=window, agg_hook=agg_hook)
    typed = translate_formula(formula, result_ctx)
    stage1: List[Tuple[str, exp.Expression]] = []
    while True:
        # a window function cannot contain another one: lift the innermost into a column of a first stage
        target = None
        for outer in typed.sql.find_all(exp.Window):
            inner = [node for node in outer.this.find_all(exp.Window) if node is not outer]
            for node in inner:
                if not [x for x in node.this.find_all(exp.Window) if x is not node]:
                    target = node
                    break
            if target is not None:
                break
        if target is None:
            break
        name = "{}_n{}".format(prefix, len(stage1))
        stage1.append((name, target.copy()))
        if target is typed.sql:
            break
        target.replace(exp.column(name))
    if window.peers:
        # atLevel: tied rows share their group's result, so frames that only reach UNBOUNDED / CURRENT ROW become RANGE frames
        def to_range(node):
            if isinstance(node, exp.WindowSpec) and str(node.args.get("kind")).upper() == "ROWS" and all(
                str(node.args.get(key)).upper() in ("UNBOUNDED", "CURRENT ROW") for key in ("start", "end")
            ):
                node = node.copy()
                node.set("kind", "RANGE")
            return node

        typed.sql = typed.sql.transform(to_range)
    recursive = any(
        isinstance(node, exp.Anonymous) and str(node.this).upper() == "__TC_PV"
        for node in typed.sql.walk()
    )
    return TCPlan(
        out_key=out_key,
        hidden=hidden,
        window_expr=typed.sql,
        type=typed.type,
        stage1=stage1,
        recursive=recursive,
        partition_by=[column.copy() for column in window.partition_by],
        order_by=[(column.copy(), bool(desc)) for column, desc in window.order_by],
    )


def _quote_identifier(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def _is_integer(value: object) -> bool:
    return isinstance(value, numbers.Integral) and not isinstance(value, bool)


def _is_number(value: object) -> bool:
    return not isinstance(value, bool) and isinstance(
        value, (numbers.Real, decimal.Decimal)
    )


def _duckdb_type(values: Sequence[object]) -> str:
    """Infer a useful DuckDB type while ignoring NULL placeholders."""
    non_null = [value for value in values if value is not None]
    if not non_null:
        # Numeric table calcs must still work when every input value is NULL.
        return "DOUBLE"
    if all(isinstance(value, bool) for value in non_null):
        return "BOOLEAN"
    if all(_is_integer(value) for value in non_null):
        return "BIGINT"
    if all(_is_number(value) for value in non_null):
        return "DOUBLE"
    if all(isinstance(value, datetime.date) for value in non_null):
        if any(isinstance(value, datetime.datetime) for value in non_null):
            return "TIMESTAMP"
        return "DATE"
    if all(isinstance(value, str) for value in non_null):
        return "VARCHAR"
    if all(isinstance(value, (bytes, bytearray)) for value in non_null):
        return "BLOB"
    return "VARCHAR"


def run_table_calcs(
    plans: Sequence[TCPlan],
    columns: Sequence[str],
    rows: Sequence[Sequence[object]],
) -> List[list]:
    """Evaluate all plans in one DuckDB query and restore input row order."""
    plan_list = list(plans)
    column_names = [str(column) for column in columns]
    row_list = [list(row) for row in rows]

    if not row_list:
        return []
    if not plan_list:
        return [[] for _ in row_list]

    if len(set(column_names)) != len(column_names):
        raise ValueError("Result column keys must be unique")
    if "__ord" in column_names:
        raise ValueError("__ord is reserved for table-calculation row ordering")
    for row in row_list:
        if len(row) != len(column_names):
            raise ValueError(
                "Each result row must have exactly {} values".format(
                    len(column_names)
                )
            )

    connection = duckdb.connect(":memory:")
    try:
        definitions = ["__ord BIGINT"]
        for index, name in enumerate(column_names):
            values = [row[index] for row in row_list]
            definitions.append(
                "{} {}".format(
                    _quote_identifier(name), _duckdb_type(values)
                )
            )

        connection.execute(
            "CREATE TABLE res ({})".format(", ".join(definitions))
        )
        parameters = [
            tuple([ordinal] + row)
            for ordinal, row in enumerate(row_list)
        ]
        placeholders = ", ".join(
            ["?"] * (len(column_names) + 1)
        )
        connection.executemany(
            "INSERT INTO res VALUES ({})".format(placeholders),
            parameters,
        )

        for plan in plan_list:
            for name, expression in plan.stage1:   # nested table calcs: add their columns to `res` one by one
                connection.execute(
                    "CREATE TABLE res_s AS SELECT *, {} AS {} FROM res".format(
                        expression.sql(dialect="duckdb"), _quote_identifier(name)
                    )
                )
                connection.execute("DROP TABLE res")
                connection.execute("ALTER TABLE res_s RENAME TO res")
        plain = [plan for plan in plan_list if not plan.recursive]
        columns_out: Dict[str, list] = {}
        if plain:
            select_parts = [
                "{} AS {}".format(
                    plan.window_expr.sql(dialect="duckdb"),
                    _quote_identifier(plan.out_key),
                )
                for plan in plain
            ]
            query = "SELECT {} FROM res ORDER BY res.__ord".format(
                ", ".join(select_parts)
            )
            result = connection.execute(query).fetchall()
            for position, plan in enumerate(plain):
                columns_out[plan.out_key] = [row[position] for row in result]
        for plan in plan_list:
            if plan.recursive:
                from .tc_recursive import recursive_query

                by_ord = dict(connection.execute(recursive_query(plan, column_names)).fetchall())
                columns_out[plan.out_key] = [by_ord.get(ordinal) for ordinal in range(len(row_list))]
        return [
            [columns_out[plan.out_key][index] for plan in plan_list]
            for index in range(len(row_list))
        ]
    finally:
        connection.close()


__all__ = ["TCPlan", "plan_table_calc", "run_table_calcs"]
