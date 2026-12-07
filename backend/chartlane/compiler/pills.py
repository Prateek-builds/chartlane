# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Turn sheet pills into typed, base-row SQL expressions."""

from typing import Any, Dict

from .errors import FormulaError
from .funcdef import Ctx
from .parser import parse
from .pill_common import (
    PillInfo,
    _DATE_TYPES,
    _NUMERIC_TYPES,
    _OUTPUT_TYPES,
    _display_name,
    _field_ref,
    _known_type,
    _lookup_key,
)
from .pill_aggs import _AGGREGATES, _aggregate_info, _aggregate_sql
from .pill_dates import _DATE_PARTS, _TIME_PARTS, _TRUNC_PARTS, _date_info
from .pill_tablecalc import (
    _contains_tablecalc,
    _is_tablecalc_call,
    _map_children,
    _map_value,
    _translate_tablecalc_calc,
    _without_tablecalcs,
)
from .translate import Typed, translate_formula


def _tablecalc_info(
    pill: Dict[str, Any],
    shelf: str,
    field: str,
    alias: Any,
    discrete: bool,
    agg: str,
    typed: Typed,
    formula: str,
) -> PillInfo:
    return PillInfo(
        pill=pill,
        shelf=shelf,
        name=_display_name(alias, field),
        field=field,
        type=_known_type(typed.type, "real"),
        role="measure",
        discrete=discrete,
        agg=agg,
        kind="tablecalc",
        sql=None,
        formula=formula,
    )


def _quick_result_type(table_calc: Dict[str, Any], current: str) -> str:
    kind = str(table_calc.get("type") or "").lower()
    if kind in {"percent_difference", "percent_of_total", "percentile", "moving_average"}:
        return "real"
    if kind in {"rank", "index"}:
        return "integer"
    return current


def _field_meta(ctx: Ctx, field: str) -> dict:
    """datasources[].fields[<name>] (case-insensitive name): type / role / defaultAgg / aliases / caption ..."""
    folded = field.casefold()
    for name, meta in (getattr(ctx, "field_meta", None) or {}).items():
        if str(name).casefold() == folded and isinstance(meta, dict):
            return meta
    return {}


def build_pill(pill: dict, shelf: str, ctx: Ctx) -> PillInfo:
    """Resolve one Pill dictionary into its display and SQL metadata."""
    field = pill.get("field")
    if not isinstance(field, str) or not field:
        raise FormulaError("A pill must name a field", 0)

    shelf = str(shelf)
    alias = pill.get("alias")
    discrete = bool(pill.get("discrete", False))
    if "discrete" not in pill and _field_meta(ctx, field).get("role") == "dimension":
        discrete = True
    agg = str(pill.get("agg") or "NONE").upper()
    wants_agg = agg == "AGG"      # Tableau's AGG(): the formula of an already-aggregate calculation, used as it is
    if wants_agg:
        agg = "NONE"
    if agg != "NONE" and agg not in _AGGREGATES and not agg.startswith("PERCENTILE:"):
        raise FormulaError("Unsupported aggregation '{}'".format(agg), 0)

    special = field.casefold()
    if special == ":measure names":
        return PillInfo(
            pill=pill,
            shelf=shelf,
            name=_display_name(alias, "Measure Names"),
            field=field,
            type="string",
            role="dimension",
            discrete=True,
            agg="NONE",
            kind="measure_names",
            sql=None,
        )
    if special == ":measure values":
        return PillInfo(
            pill=pill,
            shelf=shelf,
            name=_display_name(alias, "Measure Values"),
            field=field,
            type="real",
            role="measure",
            discrete=False,
            agg="NONE",
            kind="measure_values",
            sql=None,
        )

    field_ref = _field_ref(field)
    if ctx.set_fields and field.casefold() in {n.casefold() for n in ctx.set_fields} and agg == "NONE":
        # a data source set on a shelf shows the strings In / Out (in a calc it stays TRUE / FALSE)
        typed = translate_formula("IF {} THEN 'In' ELSE 'Out' END".format(field_ref), ctx)
        return PillInfo(
            pill=pill, shelf=shelf, name=_display_name(alias, field), field=field, type="string",
            role="dimension", discrete=True, agg="NONE", kind="dim", sql=typed.sql,
        )
    calc_key = _lookup_key(ctx.calcs, field)
    calc_formula = ctx.calcs[calc_key] if calc_key is not None else None
    calc_node = parse(calc_formula) if calc_formula is not None else None
    calc_has_tablecalc = (
        _contains_tablecalc(calc_node, ctx, (calc_key.casefold(),))
        if calc_node is not None and calc_key is not None
        else False
    )
    table_calc = pill.get("tableCalc")

    if calc_has_tablecalc:
        if table_calc is not None and "type" in table_calc:
            raise FormulaError("Cannot nest a quick table calculation on a table-calc field", 0)
        typed = _translate_tablecalc_calc(
            field_ref, calc_node, calc_key, ctx
        )
        return _tablecalc_info(
            pill,
            shelf,
            field,
            alias,
            discrete,
            agg,
            typed,
            calc_formula,
        )

    # Besides resolving the expression, this performs the authoritative calc /
    # field lookup, including case-insensitive names and calc cycle detection.
    typed = translate_formula(field_ref, ctx)

    if typed.has_tablecalc:
        if table_calc is not None and "type" in table_calc:
            raise FormulaError("Cannot nest a quick table calculation on a table-calc field", 0)
        return _tablecalc_info(
            pill,
            shelf,
            field,
            alias,
            discrete,
            agg,
            typed,
            calc_formula if calc_formula is not None else field_ref,
        )

    if pill.get("date") is not None and agg == "NONE" and not typed.is_agg:
        if table_calc is not None:
            raise FormulaError("A quick table calculation requires a measure", 0)
        return _date_info(pill, shelf, field, alias, discrete, typed, ctx)

    if wants_agg and not typed.is_agg:
        raise FormulaError("AGG applies only to a calculation whose formula is already an aggregate", 0)
    if typed.is_agg and ctx.row_level:
        raise FormulaError("[{}] is an aggregate calculation; it cannot be used while Aggregate Measures is off".format(field), 0)
    if typed.is_agg:
        # an aggregate calculation is never wrapped again: SUM / AVG / ... on it (old saved sheets, imported workbooks) mean AGG
        agg = "NONE"
        info = PillInfo(
            pill=pill,
            shelf=shelf,
            name=_display_name(alias, field),
            field=field,
            type=_known_type(typed.type, "real"),
            role="measure",
            discrete=discrete,
            agg="NONE",
            kind="measure",
            sql=typed.sql,
        )
    elif agg != "NONE":
        info = _aggregate_info(
            pill, shelf, field, alias, discrete, agg, typed, ctx
        )
    elif typed.type in _NUMERIC_TYPES and not discrete and shelf != "path":   # a Path pill is a grouping dimension, never summed
        meta = _field_meta(ctx, field)
        default = str(meta.get("defaultAgg") or "SUM").upper()
        info = _aggregate_info(
            pill, shelf, field, alias, discrete, default if default in _AGGREGATES else "SUM", typed, ctx
        )
    else:
        info = PillInfo(
            pill=pill,
            shelf=shelf,
            name=_display_name(alias, field),
            field=field,
            type=_known_type(typed.type, "string"),
            role="dimension",
            discrete=discrete,
            agg="NONE",
            kind="dim",
            sql=typed.sql,
        )

    if table_calc is not None:
        if info.kind != "measure":
            raise FormulaError("A quick table calculation requires a measure", 0)

        if info.agg == "NONE" and typed.is_agg and calc_formula is not None:
            inner_formula = calc_formula
        elif info.agg != "NONE":
            inner_formula = "{}({})".format(info.agg, field_ref)
        else:
            inner_formula = field_ref

        # Imported lazily: tablecalc itself depends on pill metadata.
        from .tablecalc import quick_formula

        info.formula = quick_formula(table_calc, inner_formula)
        info.type = _quick_result_type(table_calc, info.type)
        info.kind = "tablecalc"
        info.sql = None

    return info


__all__ = ["PillInfo", "build_pill"]
