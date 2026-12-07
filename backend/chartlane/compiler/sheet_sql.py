# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Build the aggregated SQL query for a collected sheet."""

from typing import Any, Dict, Iterable, List, Optional, Tuple

import sqlglot
from sqlglot import exp

from .filters import build_filters
from .funcdef import lit
from .pills import build_pill
from .sheet_model import SheetModel


def _table(name: str) -> exp.Table:
    return exp.Table(this=exp.Identifier(this=name, quoted=False))


def _alias(expression: exp.Expression, name: str) -> exp.Expression:
    return exp.alias_(expression.copy(), str(name))


def _cte(name: str, statement: exp.Expression) -> exp.CTE:
    return exp.CTE(
        this=statement,
        alias=exp.TableAlias(
            this=exp.Identifier(this=name, quoted=False)
        ),
    )


def _conjunction(
    conditions: Iterable[exp.Expression],
) -> Optional[exp.Expression]:
    remaining = list(conditions)
    if not remaining:
        return None

    result = remaining[0].copy()
    for condition in remaining[1:]:
        result = exp.And(this=result, expression=condition.copy())
    return result


def _left_joins(
    statement: exp.Select,
    joins: Iterable[Tuple[str, List[Tuple[exp.Expression, str]]]],
) -> exp.Select:
    for cte_name, keys in joins:
        predicates: List[exp.Expression] = []
        for source_expression, cte_column in keys:
            predicates.append(
                exp.NullSafeEQ(
                    this=source_expression.copy(),
                    expression=exp.Column(
                        this=exp.Identifier(this=cte_column, quoted=False),
                        table=exp.Identifier(this=cte_name, quoted=False),
                    ),
                )
            )

        on = _conjunction(predicates)
        if on is None:
            on = exp.Boolean(this=True)
        statement = statement.join(
            _table(cte_name), on=on, join_type="left"
        )
    return statement


def _projections(
    columns: Iterable[Tuple[str, Any]],
) -> List[exp.Expression]:
    return [
        _alias(info.sql, key)
        for key, info in columns
        if info.sql is not None
    ]


def _select_list(
    model: SheetModel,
    hidden: Iterable[Tuple[str, exp.Expression]],
    mode: Any,
) -> Tuple[List[exp.Expression], List[exp.Expression], bool]:
    """Return projections, grouping expressions, and whether this is main mode."""
    by_key = dict(model.cols)

    if mode == "main":
        columns = [
            (key, info)
            for key, info in model.cols
            if info.kind != "tablecalc" and info.sql is not None
        ]
        projections = _projections(columns)
        projections.extend(
            _alias(expression, alias) for alias, expression in hidden
        )
        group_by = [
            info.sql.copy()
            for _, info in columns
            if info.kind == "dim" and info.sql is not None
        ]
        if model.ctx.row_level:
            group_by = []       # Aggregate Measures off: one row per record
        return projections, group_by, True

    if mode == "grand":
        columns = [
            (key, by_key[key])
            for key in model.measure_keys
            if key in by_key and by_key[key].sql is not None
        ]
        return _projections(columns), [], False

    if (
        isinstance(mode, (tuple, list))
        and len(mode) == 2
        and str(mode[0]).lower() == "sub"
    ):
        count = int(mode[1])
        if count < 0:
            raise ValueError("A subtotal dimension count cannot be negative")

        dimension_columns = [
            (key, by_key[key])
            for key in model.dim_keys[:count]
            if key in by_key and by_key[key].sql is not None
        ]
        measure_columns = [
            (key, by_key[key])
            for key in model.measure_keys
            if key in by_key and by_key[key].sql is not None
        ]
        projections = _projections(dimension_columns + measure_columns)
        group_by = [info.sql.copy() for _, info in dimension_columns]
        return projections, group_by, False

    raise ValueError("Unsupported sheet query mode: {!r}".format(mode))


def _find_sort_column(
    model: SheetModel, field: Any, kind: Optional[str] = None
) -> Optional[Tuple[str, Any]]:
    if not isinstance(field, str):
        return None

    def wanted(info: Any) -> bool:
        return kind is None or info.kind == kind

    folded = field.casefold()
    for key, info in model.cols:
        if (
            wanted(info)
            and isinstance(info.field, str)
            and info.field.casefold() == folded
        ):
            return key, info

    for key, info in model.cols:
        if not wanted(info):
            continue
        if field == key:
            return key, info
        if isinstance(info.name, str) and info.name.casefold() == folded:
            return key, info
    return None


def _sort_literal(value: Any, type_name: str) -> exp.Expression:
    if isinstance(value, str) and type_name in {"date", "datetime"}:
        target = "DATE" if type_name == "date" else "TIMESTAMP"
        return exp.Cast(
            this=exp.Literal.string(value),
            to=exp.DataType.build(target),
        )
    return lit(value)


def _manual_order(
    expression: exp.Expression, values: List[Any], type_name: str
) -> exp.Expression:
    branches = []
    for index, value in enumerate(values):
        if value is None:
            condition: exp.Expression = exp.Is(
                this=expression.copy(), expression=exp.Null()
            )
        else:
            condition = exp.EQ(
                this=expression.copy(),
                expression=_sort_literal(value, type_name),
            )
        branches.append(
            exp.If(
                this=condition,
                true=exp.Literal.number(index),
            )
        )

    return exp.Case(
        ifs=branches,
        default=exp.Literal.number(len(values)),
    )


def _parent_dims(model: SheetModel, key: str) -> List[Tuple[str, Any]]:
    """The dimensions before `key` on its own shelf (Category before Sub-Category): its parents in a nested sort."""
    for keys in (model.col_dim_keys, model.row_dim_keys):
        if key in keys:
            by_key = dict(model.cols)
            return [(k, by_key[k]) for k in keys[: keys.index(key)] if by_key[k].sql is not None]
    return []


def _overall_value(sort_expression: exp.Expression, member: exp.Expression) -> exp.Expression:
    """The sorted member's measure over the whole view (all its parents): a window over the grouped result.
    SUM/MIN/MAX/COUNT combine as themselves; AVG is total sum over total count, so it is the true average, not an average of averages."""
    partition = [member.copy()]

    def window(function: exp.Expression) -> exp.Expression:
        return exp.Window(this=function, partition_by=partition)

    node = sort_expression
    if isinstance(node, exp.Sum):
        return window(exp.Sum(this=node.copy()))
    if isinstance(node, exp.Min):
        return window(exp.Min(this=node.copy()))
    if isinstance(node, exp.Max):
        return window(exp.Max(this=node.copy()))
    if isinstance(node, exp.Count) and not isinstance(node.this, exp.Distinct):
        return window(exp.Sum(this=node.copy()))
    if isinstance(node, exp.Avg):
        total = window(exp.Sum(this=exp.Sum(this=node.this.copy())))
        count = window(exp.Sum(this=exp.Count(this=node.this.copy())))
        return exp.Div(this=exp.Cast(this=total, to=exp.DataType.build("DOUBLE")),
                       expression=exp.Nullif(this=count, expression=exp.Literal.number(0)))
    raise ValueError("A non-nested sort supports SUM, AVG, MIN, MAX and COUNT measures; use a nested sort for this measure")


def _unsorted_parents(model: SheetModel, key: str, sorted_fields: set) -> List[exp.Expression]:
    """Parents that have no sort of their own order ascending ahead of a nested sort, so each parent's members stay together."""
    return [info.sql.copy() for _, info in _parent_dims(model, key)
            if str(info.field).casefold() not in sorted_fields]


def _manual_parent(model: SheetModel, key: str, parent_field: Any):
    parents = _parent_dims(model, key)
    if parent_field:
        for pair in parents or [(k, i) for k, i in model.cols if i.kind == "dim"]:
            if str(pair[1].field).casefold() == str(parent_field).casefold():
                return pair
        return None
    return parents[-1] if parents else None


def _manual_by_parent(
    member: exp.Expression, member_type: str, parent: exp.Expression, parent_type: str, orders: Dict[Any, Any]
) -> exp.Expression:
    """Manual order lists per parent member: {"Furniture": ["Chairs", "Tables"], "Office": [...]} (members not listed go last)."""
    branches = []
    for parent_value, values in orders.items():
        branches.append(exp.If(
            this=exp.EQ(this=parent.copy(), expression=_sort_literal(parent_value, parent_type)),
            true=_manual_order(member, list(values or []), member_type),
        ))
    return exp.Case(ifs=branches, default=exp.Literal.number(0))


def _build_order(
    model: SheetModel, sheet: dict
) -> Tuple[List[exp.Expression], List[Tuple[str, bool]]]:
    ordered: List[exp.Expression] = []
    sort_after: List[Tuple[str, bool]] = []
    sorted_fields = {
        str(e.get("field")).casefold() for e in sheet.get("sort") or [] if isinstance(e, dict) and e.get("field")
    }

    for entry in sheet.get("sort") or []:
        if not isinstance(entry, dict):
            continue

        direction = str(entry.get("direction") or "asc").lower()
        descending = direction == "desc"
        field = entry.get("field")
        target = _find_sort_column(model, field)

        if target is not None and target[1].kind == "tablecalc":
            sort_after.append((target[0], descending))
            continue

        dimension_target = _find_sort_column(model, field, kind="dim")
        by = str(entry.get("by") or "field").lower()
        pill = entry.get("pill")

        if by == "field" and isinstance(pill, dict) and pill.get("tableCalc"):
            # sort by a table-calc value: it exists only after the calculation, so sort the finished rows by that view column
            match = [key for key, info in model.cols if isinstance(info.pill, dict)
                     and info.pill.get("field") == pill.get("field") and info.pill.get("tableCalc") == pill.get("tableCalc")
                     and str(info.pill.get("agg") or "NONE").upper() == str(pill.get("agg") or "NONE").upper()]
            if not match:
                raise ValueError("Sorting by a table calculation needs that calculation in the view")
            sort_after.append((match[0], descending))
            continue
        expression: Optional[exp.Expression] = None

        nested = entry.get("nested")
        nested = True if nested is None else bool(nested)
        extra: List[exp.Expression] = []        # keys placed before / after this one (parent grouping, member grouping)
        leading: List[exp.Expression] = []

        if by == "field" and isinstance(pill, dict) and pill:
            sort_info = build_pill(pill, "sort", model.ctx)
            if sort_info.sql is not None:
                expression = sort_info.sql.copy()
                if dimension_target is not None and dimension_target[1].sql is not None:
                    if not nested:
                        # Non-nested: the member's value over all its parents, so it holds one position in every pane
                        expression = _overall_value(expression, dimension_target[1].sql)
                        extra.append(dimension_target[1].sql.copy())   # equal totals keep the member's rows together
                    else:
                        leading = _unsorted_parents(model, dimension_target[0], sorted_fields)
        elif by in {"alpha", "field"}:
            if dimension_target is not None and dimension_target[1].sql is not None:
                expression = dimension_target[1].sql.copy()
        elif by == "manual":
            values = entry.get("order") or []
            orders = entry.get("orders")
            if dimension_target is not None and dimension_target[1].sql is not None and isinstance(orders, dict) and orders:
                parent = _manual_parent(model, dimension_target[0], entry.get("parent"))
                if parent is None:
                    raise ValueError("A manual sort per parent needs a parent dimension in the view")
                expression = _manual_by_parent(
                    dimension_target[1].sql, dimension_target[1].type, parent[1].sql, parent[1].type, orders
                )
                leading = _unsorted_parents(model, dimension_target[0], sorted_fields)
            elif (
                dimension_target is not None
                and dimension_target[1].sql is not None
                and values
            ):
                expression = _manual_order(
                    dimension_target[1].sql,
                    list(values),
                    dimension_target[1].type,
                )

        if expression is not None:
            for parent_expression in leading:
                ordered.append(exp.Ordered(this=parent_expression, desc=False, nulls_first=True))
            ordered.append(
                exp.Ordered(
                    this=expression,
                    desc=descending,
                    nulls_first=not descending,   # Tableau sorts NULL as the lowest value: first ascending, last descending
                )
            )
            for key in extra:
                ordered.append(exp.Ordered(this=key, desc=False, nulls_first=True))

    # A dimension on Path groups like Detail, and the mark connects its points in the path field's order
    for _, info in model.cols:
        if info.shelf == "path" and info.kind == "dim" and info.sql is not None:
            ordered.append(exp.Ordered(this=info.sql.copy(), desc=False, nulls_first=True))

    return ordered, sort_after


def build_select(
    model: SheetModel,
    sheet: dict,
    engine: Any,
    parameter_values: Optional[Dict[str, Any]] = None,
    selection: Optional[Dict[str, Any]] = None,
    hidden: Iterable[Tuple[str, exp.Expression]] = (),
    mode: Any = "main",
) -> Tuple[str, List[Tuple[str, bool]]]:
    """Compile a sheet model into its CTE pipeline and aggregated SELECT."""
    filter_plan = build_filters(
        sheet.get("filters") or [],
        model.ctx,
        rel="ctxf",
        parameter_values=parameter_values or {},
        selection=selection,
        base_rel="base",
    )

    projections, group_by, is_main = _select_list(model, hidden, mode)
    if is_main:
        ordered, sort_after = _build_order(model, sheet)
    else:
        ordered, sort_after = [], []

    relation = sqlglot.parse_one(engine.relation, read=engine.dialect)
    base = exp.select("*").from_(relation)

    ctxf = exp.select("*").from_(_table("base"))
    context_condition = _conjunction(filter_plan.context)
    if context_condition is not None:
        ctxf = ctxf.where(context_condition)

    dimf = exp.select("*").from_(_table("ctxf"))
    dimf = _left_joins(dimf, model.lod.fixed_joins())
    dimension_condition = _conjunction(filter_plan.dimension)
    if dimension_condition is not None:
        dimf = dimf.where(dimension_condition)

    final = exp.Select(expressions=projections).from_(_table("dimf"))
    final = _left_joins(final, model.lod.inex_joins())

    if group_by:
        final = final.group_by(*group_by)

    measure_condition = _conjunction(filter_plan.measure)
    if measure_condition is not None:
        final = final.where(measure_condition) if model.ctx.row_level else final.having(measure_condition)

    if ordered:
        final = final.order_by(*ordered)

    ctes: List[exp.CTE] = [
        _cte("base", base),
        _cte("ctxf", ctxf),
    ]
    for name, statement in model.lod.fixed_ctes("ctxf"):
        ctes.append(_cte(name, statement))
    ctes.append(_cte("dimf", dimf))
    for name, statement in model.lod.inex_ctes("dimf"):
        ctes.append(_cte(name, statement))

    # Render the WITH clause together with the final SELECT explicitly. This
    # keeps the CTEs in the pipeline for all supported sqlglot generator paths.
    with_sql = exp.With(expressions=ctes).sql(dialect=engine.dialect)
    select_sql = final.sql(dialect=engine.dialect)
    return "{} {}".format(with_sql, select_sql), sort_after


__all__ = ["build_select"]
