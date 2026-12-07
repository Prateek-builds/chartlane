# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Build the SQL and result-layer plans for one sheet."""

from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from chartlane.identity import ViewerContext

from .sheet_model import collect, column_dicts
from .sheet_sql import build_select
from .tablecalc import quick_formula
from .tc_plan import TCPlan, plan_table_calc


@dataclass
class CompiledSheet:
    """The base query, table-calculation plans, and total queries for a sheet."""

    sql: str
    columns: List[dict]
    keys: List[str]
    select_keys: List[str]
    tc_plans: List[TCPlan]
    tc_keys: List[str]
    dim_keys: List[str]
    measure_keys: List[str]
    measure_names: List[str]
    mv: Optional[Dict[str, Any]]
    grand_sql: Optional[str]
    sub_sqls: List[str]
    sort_after: List[Tuple[str, bool]]
    warnings: List[str]


def _field_ref(field: str) -> str:
    return "[" + str(field).replace("]", "]]" ) + "]"


def _calc_formula(ctx: Any, field: str) -> Optional[str]:
    if field in ctx.calcs:
        return ctx.calcs[field]
    folded = str(field).casefold()
    for name, formula in ctx.calcs.items():
        if str(name).casefold() == folded:
            return formula
    return None


def _table_calc_formula(info: Any, ctx: Any) -> str:
    """Return the pill's formula, rebuilding a quick formula when necessary."""
    formula = info.formula
    table_calc = info.pill.get("tableCalc") or {}
    if not formula and table_calc:
        field_ref = _field_ref(info.field)
        agg = str(info.agg or "NONE").upper()
        if agg != "NONE":
            inner = "{}({})".format(agg, field_ref)
        else:
            inner = _calc_formula(ctx, info.field) or field_ref
        formula = quick_formula(table_calc, inner)

    if not formula:
        raise ValueError(
            "Table calculation column '{}' has no formula".format(info.name)
        )
    return formula


def _ytd_restart_key(table_calc: dict, model) -> Optional[str]:
    """YTD total restarts every year: the first date dimension in the view that shows the year part."""
    if table_calc.get("type") != "ytd_total":
        return None
    for key, info in model.cols:
        date = (info.pill or {}).get("date") or {}
        if info.kind == "dim" and str(date.get("part") or "").lower() == "year":
            return key
    raise ValueError("A year-to-date total needs a date dimension with the Year part in the view")


def build_sql(
    workbook: dict,
    sheet: dict,
    engine: Any,
    parameter_values: Optional[Dict[str, Any]] = None,
    selection: Optional[Dict[str, List[Any]]] = None,
    viewer: Optional[ViewerContext] = None,
) -> CompiledSheet:
    """Collect a sheet model and compile its base, table-calc, and total SQL."""
    model = collect(workbook, sheet, engine, parameter_values, viewer=viewer)

    tc_plans: List[TCPlan] = []
    hidden: List[Tuple[str, Any]] = []
    hidden_aliases = set()

    for key, info in model.cols:
        if info.kind != "tablecalc":
            continue

        table_calc = info.pill.get("tableCalc") or {}
        formula = _table_calc_formula(info, model.ctx)
        compute_using = table_calc.get("computeUsing") or "table_across"
        fields = table_calc.get("fields") or []

        plan = plan_table_calc(
            formula,
            model.ctx,
            key,
            compute_using,
            fields,
            model.col_dim_keys,
            model.row_dim_keys,
            model.field_keys,
            table_calc.get("restartEvery") or _ytd_restart_key(table_calc, model),
            table_calc.get("atLevel"),
        )
        tc_plans.append(plan)

        for alias, expression in plan.hidden:
            if alias in hidden_aliases:
                continue
            hidden_aliases.add(alias)
            hidden.append((alias, expression))

    sql, sort_after = build_select(
        model,
        sheet,
        engine,
        parameter_values,
        selection,
        hidden=hidden,
    )

    totals = {} if model.ctx.row_level else (sheet.get("totals") or {})
    grand_sql: Optional[str] = None
    sub_sqls: List[str] = []

    if totals.get("grandRow") or totals.get("grandColumn"):
        grand_sql, _ = build_select(
            model,
            sheet,
            engine,
            parameter_values,
            selection,
            mode="grand",
        )

    if totals.get("subtotals"):
        for level in range(1, len(model.dim_keys)):
            sub_sql, _ = build_select(
                model,
                sheet,
                engine,
                parameter_values,
                selection,
                mode=("sub", level),
            )
            sub_sqls.append(sub_sql)

    columns = column_dicts(model)
    keys = [key for key, _ in model.cols]
    select_keys = [
        key for key, info in model.cols if info.kind != "tablecalc"
    ] + [alias for alias, _ in hidden]

    if model.mv is not None:
        measure_names = list(model.mv["names"])
    else:
        measure_names = [
            info.name for key, info in model.cols if key in model.measure_keys
        ]

    return CompiledSheet(
        sql=sql,
        columns=columns,
        keys=keys,
        select_keys=select_keys,
        tc_plans=tc_plans,
        tc_keys=list(model.tc_keys),
        dim_keys=list(model.dim_keys),
        measure_keys=list(model.measure_keys),
        measure_names=measure_names,
        mv=model.mv,
        grand_sql=grand_sql,
        sub_sqls=sub_sqls,
        sort_after=sort_after,
        warnings=[],
    )


__all__ = ["CompiledSheet", "build_sql"]
