# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Collect the pills of a sheet into a ordered, LOD-aware sheet model."""

from dataclasses import dataclass, replace
from typing import Any, Dict, List, Optional, Tuple

from sqlglot import exp

from chartlane.identity import ViewerContext

from .funcdef import Ctx
from .lod import LODManager
from .pills import PillInfo, build_pill
from .sheet_dsfilters import (
    _DS_BASE,
    _DS_RELATION,
    _RAW_RELATION,
    _conjunction,
    _datasource,
    _inline_unfiltered_relation,
    _install_datasource_filters,
    _reset_datasource_relation,
    _unfiltered_subquery,
)
from .sheet_shelves import (
    _as_pills,
    _contains_lod,
    _defer_until_lod_hook,
    _is_aggregate_expression,
    _lookup_key,
    _new_mv,
    _pill_signature,
    _shelf_pills,
    _wrap_inex_columns,
)


@dataclass
class SheetModel:
    ctx: Ctx
    lod: LODManager
    cols: List[Tuple[str, PillInfo]]
    dim_keys: List[str]
    measure_keys: List[str]
    tc_keys: List[str]
    col_dim_keys: List[str]
    row_dim_keys: List[str]
    field_keys: Dict[str, str]
    mv: Optional[Dict[str, Any]]


def _fiscal_start(datasource: dict) -> int:
    try:
        month = int(datasource.get("fiscalYearStart") or 1)
    except (TypeError, ValueError):
        month = 1
    return month if 1 <= month <= 12 else 1


def make_ctx(
    workbook: dict,
    sheet: dict,
    engine: Any,
    parameter_values: Optional[Dict[str, Any]] = None,
    viewer: Optional[ViewerContext] = None,
) -> Ctx:
    """Build the translation context for one sheet and its data source."""
    overrides = parameter_values or {}
    fields = {field["name"]: field["type"] for field in engine.fields()}
    calcs = {
        calc["name"]: calc["formula"]
        for calc in (workbook.get("calcs", []) or [])
        if calc.get("datasource") == sheet["datasource"]
    }
    params = {}
    for parameter in workbook.get("parameters", []) or []:
        name = parameter["name"]
        value = overrides.get(name, parameter["value"])
        if parameter["type"] in ("date", "datetime") and isinstance(value, str) and value.strip().casefold() in ("today", "now"):
            # "Current date" / "Today" as a date parameter's value: resolved when the sheet is compiled
            import datetime as _dt

            value = (_dt.date.today().isoformat() if parameter["type"] == "date" or value.strip().casefold() == "today"
                     else _dt.datetime.now().replace(microsecond=0).isoformat(sep=" "))
        params[name] = (parameter["type"], value)

    datasource = _datasource(workbook, sheet) or {}
    field_meta = dict(datasource.get("fields") or {})
    column = None
    overrides = {
        name: str(meta.get("type")).lower()
        for name, meta in field_meta.items()
        if isinstance(meta, dict) and meta.get("type") and name in fields and str(meta["type"]).lower() != fields[name]
    }
    if overrides:
        # a type override re-types the column: values are cast (TRY_CAST: values that do not fit become NULL)
        from .translate import _quoted_column

        duck = {"integer": "BIGINT", "real": "DOUBLE", "string": "VARCHAR", "date": "DATE", "datetime": "TIMESTAMP", "boolean": "BOOLEAN"}
        for name, new_type in overrides.items():
            if new_type in duck:
                fields[name] = new_type

        def column(name, _duck=duck, _over=overrides):
            base = _quoted_column(name)
            new_type = _over.get(name)
            if new_type in _duck:
                return exp.TryCast(this=base, to=exp.DataType.build(_duck[new_type]))
            return base
    # groups, sets and bins of the data source become calculated fields
    from .ds_fields import ds_field_formulas

    extra_calcs, set_names = ds_field_formulas(datasource, list(fields) + list(calcs))
    calcs.update(extra_calcs)
    start_of_week = str(
        datasource.get("startOfWeek") or "sunday"
    ).lower()

    return Ctx(
        fields=fields,
        calcs=calcs,
        params=params,
        dialect=engine.dialect,
        start_of_week=start_of_week,
        column=column,
        field_meta=field_meta,
        fiscal_year_start=_fiscal_start(datasource),
        set_fields=set_names,
        row_level=sheet.get("aggregateMeasures") is False,
        target_dialect=str(getattr(engine, "target", "") or ""),
        viewer=viewer,
    )


def collect(
    workbook: dict,
    sheet: dict,
    engine: Any,
    parameter_values: Optional[Dict[str, Any]] = None,
    viewer: Optional[ViewerContext] = None,
) -> SheetModel:
    """Resolve all sheet pills without assembling the sheet's SQL query."""
    _reset_datasource_relation(engine)
    base_ctx = make_ctx(workbook, sheet, engine, parameter_values, viewer)

    datasource = _datasource(workbook, sheet)
    if datasource is not None:
        _install_datasource_filters(
            datasource, engine, base_ctx, parameter_values
        )

    entries: List[Tuple[str, dict]] = []
    seen = set()
    mv: Optional[Dict[str, Any]] = None

    for shelf, pill in _shelf_pills(sheet):
        signature = _pill_signature(pill)
        if signature in seen:
            continue
        seen.add(signature)

        field = pill.get("field")
        special = field.casefold() if isinstance(field, str) else ""
        if special == ":measure names":
            if mv is None:
                mv = _new_mv(shelf)
            else:
                mv["names_shelf"] = shelf
            continue
        if special == ":measure values":
            if mv is None:
                mv = _new_mv(
                    shelf if shelf in {"columns", "rows"} else "columns"
                )
            continue

        entries.append((shelf, pill))

    # The Measure Values card is separate from the ordinary shelves. Its
    # columns are appended even when one of the same measures is also shown on
    # another shelf; duplicates within the card itself are suppressed.
    if mv is not None:
        value_seen = set()
        for pill in _as_pills(sheet.get("measureValues")):
            if not pill:
                continue
            signature = _pill_signature(pill)
            if signature in value_seen:
                continue
            value_seen.add(signature)

            field = pill.get("field")
            special = field.casefold() if isinstance(field, str) else ""
            if special in {":measure names", ":measure values"}:
                continue
            entries.append(("measure_values", pill))

    infos: List[Optional[PillInfo]] = [None] * len(entries)
    deferred: List[int] = []

    # Dimensions must be resolved first because their expressions define the
    # viz-level grouping used by INCLUDE and EXCLUDE LODs. Non-obvious calc
    # pills may be probed here for classification; measures are always rebuilt
    # below with the installed LOD hook.
    for index, (shelf, pill) in enumerate(entries):
        if _defer_until_lod_hook(pill, base_ctx):
            deferred.append(index)
            continue

        info = build_pill(pill, shelf, base_ctx)
        if info.kind == "dim":
            infos[index] = info
        else:
            deferred.append(index)

    viz_dims: List[exp.Expression] = [
        info.sql
        for info in infos
        if info is not None and info.kind == "dim" and info.sql is not None
    ]

    lod = LODManager(dialect=base_ctx.dialect)
    lod_kinds: Dict[str, str] = {}

    def lod_hook(kind, dims_typed, inner_typed, outer_agg=None):
        column = lod.register(
            kind,
            [dim.sql for dim in dims_typed],
            inner_typed.sql,
            viz_dims=viz_dims,
            outer_agg=outer_agg or "AVG",
        )
        lod_kinds[column.name] = str(kind).upper()
        return column

    ctx = replace(base_ctx, lod_hook=lod_hook)

    for index in deferred:
        shelf, pill = entries[index]
        info = build_pill(pill, shelf, ctx)
        infos[index] = info
        # This is uncommon (an LOD-bearing calc can itself be discrete), but
        # keeping the list current makes subsequent LOD registrations correct.
        if info.kind == "dim" and info.sql is not None:
            viz_dims.append(info.sql)

    inex_columns = {
        name
        for name, kind in lod_kinds.items()
        if kind in {"INCLUDE", "EXCLUDE"}
    }
    if inex_columns:
        for index, info in enumerate(infos):
            if (
                info is not None
                and info.kind == "measure"
                and info.sql is not None
            ):
                infos[index] = replace(
                    info,
                    sql=_wrap_inex_columns(info.sql, inex_columns),
                )

    cols: List[Tuple[str, PillInfo]] = []
    dim_keys: List[str] = []
    measure_keys: List[str] = []
    tc_keys: List[str] = []
    col_dim_keys: List[str] = []
    row_dim_keys: List[str] = []
    field_keys: Dict[str, str] = {}

    for info in infos:
        if info is None:
            raise RuntimeError("A sheet pill was not resolved")

        key = "c{}".format(len(cols))
        cols.append((key, info))

        if info.kind == "dim":
            dim_keys.append(key)
            field_keys.setdefault(info.field, key)
            if info.shelf == "columns":
                col_dim_keys.append(key)
            elif info.shelf == "rows":
                row_dim_keys.append(key)
        elif info.kind == "tablecalc":
            tc_keys.append(key)
        elif info.kind == "measure":
            measure_keys.append(key)

        if info.shelf == "measure_values" and mv is not None:
            mv["value_keys"].append(key)
            mv["names"].append(info.name)

    return SheetModel(
        ctx=ctx,
        lod=lod,
        cols=cols,
        dim_keys=dim_keys,
        measure_keys=measure_keys,
        tc_keys=tc_keys,
        col_dim_keys=col_dim_keys,
        row_dim_keys=row_dim_keys,
        field_keys=field_keys,
        mv=mv,
    )


def column_dicts(model: SheetModel) -> List[dict]:
    """Return the API column metadata for the model's physical result columns."""
    columns = []
    for key, info in model.cols:
        column = {
            "key": key,
            "name": info.name,
            "field": info.field,
            "shelf": info.shelf,
            "type": info.type,
            "role": info.role,
            "discrete": info.discrete,
            "agg": info.agg,
        }
        date = (info.pill or {}).get("date") if isinstance(info.pill, dict) else None
        if date:
            column["date"] = dict(date)   # lets post-processing (missing-value densification) know the period
        total_using = (info.pill or {}).get("totalUsing") if isinstance(info.pill, dict) else None
        if total_using and info.role == "measure":
            column["totalUsing"] = total_using   # Total Using of this measure (sum/avg/min/max/auto), read by totals_agg
        table_calc = (info.pill or {}).get("tableCalc") if isinstance(info.pill, dict) else None
        if table_calc:
            column["_tc"] = table_calc    # consumed by tc_format.apply_default_formats (per-column default number format)
        columns.append(column)
    return columns


__all__ = ["SheetModel", "make_ctx", "collect", "column_dicts"]
