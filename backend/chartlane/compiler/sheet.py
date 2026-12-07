# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Execute a compiled sheet and assemble its JSON-safe QueryResult."""

import time
from typing import Any, Dict, List, Optional

from chartlane.identity import ViewerContext

from chartlane.connectors.base import ConnectorError
from .errors import FormulaError
from .sheet_build import build_sql
from .sheet_post import (
    _attach_field_aliases,
    _execute_sql,
    _json_safe,
    _json_safe_rows,
    _normalize_subtotal_row,
    _pill_shelf,
    _post_filter_rows,
    _sort_rows,
    _split_table_calc_filters,
    _unpivot_measure_values,
)
from .tc_plan import run_table_calcs


def compile_sheet(
    workbook: dict,
    sheet: dict,
    parameter_values: Optional[Dict[str, Any]] = None,
    selection: Optional[Dict[str, List[Any]]] = None,
    engine: Any = None,
    viewer: Optional[ViewerContext] = None,
) -> dict:
    """Compile, execute, and post-process one sheet into a QueryResult dictionary."""
    started = time.perf_counter()
    pages_pill = sheet.get("pages") if isinstance(sheet.get("pages"), dict) and sheet["pages"].get("field") else None
    if pages_pill:
        # Pages: one result for every page; the pages pill rides along as a detail dimension and is tagged shelf 'pages'
        marks = dict(sheet.get("marks") or {})
        marks["detail"] = list(marks.get("detail") or []) + [dict(pages_pill, agg="NONE", discrete=True, tableCalc=None)]
        sheet = dict(sheet, marks=marks)
    from .sheet_shelves import _shelf_pills

    if not any(True for _ in _shelf_pills(sheet)) and not sheet.get("measureValues"):
        # no pill on any shelf (the editor before the first field is dropped): Tableau shows an empty view, no SQL runs
        return {"columns": [], "rows": [], "measureNames": [], "totals": {"grand": [], "sub": []},
                "sql": "", "ms": 0, "warnings": []}
    if engine is None:
        # Import lazily so compilation tests and embedders can supply their own engine.
        from chartlane.data.store import get_engine

        engine = get_engine(sheet["datasource"])

    from .filter_measure_names import prefilter_measure_names

    sheet, selection, keep_nothing = prefilter_measure_names(workbook, sheet, selection, engine, parameter_values, viewer)
    sheet, post_filters = _split_table_calc_filters(workbook, sheet, engine, parameter_values, viewer)
    try:
        compiled = build_sql(
            workbook,
            sheet,
            engine,
            parameter_values,
            selection,
            viewer=viewer,
        )
    except FormulaError:
        raise
    except ValueError:
        raise
    except ConnectorError:
        raise   # identity / connection errors keep their type so the API can answer 401/403/502
    except Exception as exc:
        raise ValueError("Sheet SQL compilation failed: {}".format(exc)) from exc

    base_columns, base_rows = _execute_sql(engine, compiled.sql, "Sheet SQL")
    select_keys = list(compiled.select_keys)
    if len(base_columns) != len(select_keys):
        raise ValueError(
            "Sheet SQL returned {} columns, but the compiled result requires {} "
            "visible and hidden columns".format(len(base_columns), len(select_keys))
        )
    for row in base_rows:
        if len(row) != len(select_keys):
            raise ValueError(
                "Sheet SQL row has {} values; expected {}".format(
                    len(row), len(select_keys)
                )
            )

    show_empty = sheet.get("showEmpty")
    show_missing = [str(name) for name in (sheet.get("showMissing") or [])]
    if show_missing and not show_empty:
        # the date / bin pill menu's "Show Missing Values": the listed pills (by display name) get every period between MIN and MAX
        show_empty = {"missingValues": "gaps", "only": set(show_missing)}
    if show_empty:
        # densify the aggregated rows BEFORE the table calculations, so running totals, lookups and ranks see the filled periods
        from .densify import densify

        by_key = {column["key"]: column for column in compiled.columns}
        meta = [by_key.get(key) or {"key": key, "role": "measure", "agg": "SUM", "shelf": "hidden"} for key in select_keys]
        from .sheet_model import _datasource

        bins = {str(b.get("name")).casefold(): b for b in ((_datasource(workbook, sheet) or {}).get("bins") or [])}
        params = {p["name"]: p.get("value") for p in (workbook.get("parameters") or []) if isinstance(p, dict) and "name" in p}
        params.update(parameter_values or {})
        for column in meta:
            spec_bin = bins.get(str(column.get("field")).casefold())
            if spec_bin and column.get("role") == "dimension":
                size = params.get(spec_bin.get("sizeParam")) if spec_bin.get("sizeParam") else spec_bin.get("size")
                if size:
                    column["bin"] = {"size": size}   # lets densify() fill the bin starts between min and max
        densified = densify(meta, base_rows, show_empty)
        if len(densified) != len(base_rows):
            dims = [i for i, column in enumerate(meta) if column.get("role") == "dimension"]
            densified.sort(key=lambda row: tuple((row[i] is None, "" if row[i] is None else row[i]) for i in dims))
        base_rows = densified

    plans = list(compiled.tc_plans)
    try:
        tc_rows = run_table_calcs(plans, select_keys, base_rows)
    except FormulaError:
        raise
    except Exception as exc:
        raise ValueError("Table calculation SQL failed: {}".format(exc)) from exc
    if len(tc_rows) != len(base_rows):
        raise ValueError("Table calculations changed the result row count")

    columns = [dict(column) for column in compiled.columns]
    from .tc_format import apply_default_formats

    apply_default_formats(columns, sheet.get("format"))
    result_keys = [column["key"] for column in columns]
    wide_rows: List[list] = []

    for row_index, base_row in enumerate(base_rows):
        # select_keys includes visible base columns first and hidden TC inputs last.
        values = {
            key: base_row[value_index]
            for value_index, key in enumerate(select_keys)
        }
        tc_row = tc_rows[row_index]
        if len(tc_row) != len(plans):
            raise ValueError("Table calculation result has an unexpected column count")
        for plan_index, plan in enumerate(plans):
            values[plan.out_key] = tc_row[plan_index]

        missing = [key for key in result_keys if key not in values]
        if missing:
            raise ValueError(
                "Compiled result columns were not produced by SQL or table "
                "calculations: {}".format(", ".join(str(key) for key in missing))
            )
        # Splice TC values into their original shelf positions rather than appending them.
        wide_rows.append([values[key] for key in result_keys])

    from .sheet_post import _coerce_booleans

    _coerce_booleans(columns, wide_rows)
    total_columns, total_rows = columns, wide_rows      # Total Using recomputes from the wide rows (Measure Values unpivots them below)
    if post_filters:
        wide_rows = _post_filter_rows(post_filters, columns, wide_rows)
    _sort_rows(wide_rows, result_keys, columns, compiled.sort_after)

    measure_names = list(compiled.measure_names)
    if compiled.mv is not None:
        columns, wide_rows, measure_names = _unpivot_measure_values(
            compiled, sheet, columns, result_keys, wide_rows
        )
        if keep_nothing:      # every Measure Values column was filtered out: an empty view
            wide_rows, measure_names = [], []

    _attach_field_aliases(workbook, sheet, columns)

    totals: Dict[str, List[list]] = {"grand": [], "sub": []}
    has_plain_measures = bool(compiled.measure_keys)   # a sheet with only table-calc measures has nothing to total in SQL
    if compiled.grand_sql and has_plain_measures and not keep_nothing:
        _, grand_rows = _execute_sql(
            engine, compiled.grand_sql, "Grand-total SQL"
        )
        if grand_rows:
            totals["grand"] = [grand_rows[0]]

    dimension_count = len(compiled.dim_keys)
    measure_count = len(compiled.measure_keys)
    for level, sub_sql in enumerate(compiled.sub_sqls if has_plain_measures and not keep_nothing else [], start=1):
        _, sub_rows = _execute_sql(engine, sub_sql, "Subtotal SQL")
        totals["sub"].extend(
            _normalize_subtotal_row(
                row, level, dimension_count, measure_count
            )
            for row in sub_rows
        )

    totals_spec = sheet.get("totals") or {}
    from .totals_agg import apply_total_aggregation, normalize_mode

    total_mode = normalize_mode(totals_spec.get("aggregation")) or "auto"
    if totals_spec.get("aggregation") and normalize_mode(totals_spec.get("aggregation")) is None:
        raise ValueError("Unknown totals aggregation mode: {!r}".format(totals_spec.get("aggregation")))
    per_measure = totals_spec.get("aggregations") if isinstance(totals_spec.get("aggregations"), dict) else {}
    uses_total_using = total_mode != "auto" or per_measure or any(c.get("totalUsing") for c in total_columns)
    if uses_total_using and (totals["grand"] or totals["sub"]):
        grand_total, sub_total = apply_total_aggregation(
            total_mode, total_columns, total_rows, totals["grand"], totals["sub"], per_measure,
            measure_keys=set(compiled.measure_keys),
        )
        totals["grand"] = grand_total or []
        totals["sub"] = sub_total
    if compiled.mv is None and (totals["grand"] or totals["sub"]):
        from .sheet_post import totals_in_column_order

        totals["grand"], totals["sub"] = totals_in_column_order(
            columns, compiled.dim_keys, compiled.measure_keys, totals["grand"], totals["sub"]
        )

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    result = {
        "columns": columns,
        "rows": _json_safe_rows(wide_rows),
        "measureNames": measure_names,
        "totals": {
            "grand": _json_safe_rows(totals["grand"]),
            "sub": _json_safe_rows(totals["sub"]),
        },
        "sql": compiled.sql,
        "ms": elapsed_ms,
        "warnings": list(compiled.warnings or []),
    }
    path_columns = [i for i, c in enumerate(columns) if c.get("shelf") == "path"]
    if path_columns:
        # the Path dimensions group like Detail; a line / polygon connects its points in these columns' order (rows are sorted that way)
        result["path"] = {"columns": path_columns, "fields": [columns[i].get("name") for i in path_columns], "order": "ascending"}
    if totals_spec.get("position"):
        result["totals"]["position"] = str(totals_spec["position"])
    if totals_spec.get("aggregation"):
        result["totals"]["aggregation"] = total_mode
    if pages_pill:
        page_index = next((i for i, c in enumerate(columns) if c.get("field") == pages_pill["field"] and c.get("shelf") == "detail"), None)
        if page_index is not None:
            columns[page_index]["shelf"] = "pages"
            members = {row[page_index] for row in wide_rows if row[page_index] is not None}
            try:
                ordered = sorted(members)
            except TypeError:
                ordered = sorted(members, key=str)
            result["pages"] = {"field": pages_pill["field"], "values": _json_safe(ordered)}
    if sheet.get("trendLines"):
        from .trend import compute_trend_lines

        result["trendLines"] = _json_safe(compute_trend_lines(sheet, columns, wide_rows))
    if isinstance(sheet.get("forecast"), dict):       # an empty object is a forecast with all defaults (Automatic length)
        from .forecast import compute_forecast

        forecasts, forecast_warnings = compute_forecast(sheet, columns, wide_rows)
        result["forecast"] = _json_safe(forecasts)
        result["warnings"] = list(result["warnings"]) + list(forecast_warnings)
    if sheet.get("referenceLines"):
        from .ref_lines import compute_reference_lines

        params = {p["name"]: p.get("value") for p in (workbook.get("parameters") or []) if isinstance(p, dict) and "name" in p}
        params.update(parameter_values or {})
        result["referenceLines"] = _json_safe(compute_reference_lines(sheet["referenceLines"], columns, wide_rows, params))
    if sheet.get("axes"):
        from .axes import resolve_axes

        result["axes"] = _json_safe(resolve_axes(sheet["axes"], columns, wide_rows, (sheet.get("marks") or {}).get("type") or "automatic"))
    return result


__all__ = ["compile_sheet"]
