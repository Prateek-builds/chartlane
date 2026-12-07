# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Convert a Tableau worksheet element into a ChartLane SheetSpec."""

import re
from typing import Any, Dict, List, Optional, Tuple

from .filters import measure_names_pills, parse_filter
from .formatspec import parse_format
from .labels import label_options
from .real_sorts import parse_real_sorts
from .sheetextras import parse_marks_cards, parse_trend_forecast
from .styles import unmapped_style_attrs
from .pills import collect_instances, make_pill
from .shelves import parse_shelf


_MARK_TYPES = {
    "Automatic": "automatic",
    "Bar": "bar",
    "Line": "line",
    "Area": "area",
    "Circle": "circle",
    "Square": "square",
    "Shape": "shape",
    "Text": "text",
    "Pie": "pie",
    "GanttBar": "gantt",
    "Map": "map",
}
_UNSUPPORTED_MARKS = {"Map", "Polygon", "Density", "Multipolygon"}
_REFERENCE_KINDS = {
    "reference-line": "line",
    "reference-band": "band",
    "reference-distribution": "distribution",
}
_REFERENCE_SCOPES = {
    "per-table": "table",
    "per-pane": "pane",
    "per-cell": "cell",
    "table": "table",
    "pane": "pane",
    "cell": "cell",
}
_INTEGER_RE = re.compile(r"[+-]?\d+$")
_FLOAT_RE = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$")


def _local_tag(el: Any) -> str:
    return str(el.tag).rsplit("}", 1)[-1]


def _as_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").lower() in ("true", "1", "yes")


def _literal(text: Optional[str]) -> Any:
    if text is None:
        return None
    value = text.strip()
    if len(value) >= 2 and value[0] == "#" and value[-1] == "#":
        return re.split(r"[ T]", value[1:-1].strip(), maxsplit=1)[0]
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("\"", "'"):
        quote = value[0]
        return value[1:-1].replace(quote * 2, quote)
    if value.lower() == "true":
        return True
    if value.lower() == "false":
        return False
    if _INTEGER_RE.fullmatch(value):
        return int(value)
    if _FLOAT_RE.fullmatch(value):
        return float(value)
    return value


def _constant(raw: Optional[str]) -> Optional[float]:
    if raw is None:
        return None
    value = _literal(raw)
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value
    try:
        number = float(str(value))
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() else number


def _first_pill(
    expression: Optional[str],
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Optional[Dict[str, Any]]:
    refs = parse_shelf(expression or "")
    if not refs:
        return None
    return make_pill(refs[0], ctx, instances, report, where)


def _pills(
    refs: List[Dict[str, Optional[str]]],
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> List[Dict[str, Any]]:
    result = []
    for ref in refs:
        pill = make_pill(ref, ctx, instances, report, where)
        if pill is not None:
            result.append(pill)
    return result


def _parse_marks(
    panes: List[Any],
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
    shelf_has_measure_names: bool = False,
) -> Tuple[Dict[str, Any], bool]:
    first = panes[0] if panes else None
    mark_el = first.find("mark") if first is not None else None
    raw_class = (mark_el.get("class") if mark_el is not None else None) or "Automatic"
    mark_type = _MARK_TYPES.get(raw_class, "automatic")

    if raw_class in _UNSUPPORTED_MARKS or raw_class not in _MARK_TYPES:
        report.add(
            "worksheet", where, "red", code="mark_unsupported",
            message="Mark type {} is not supported by ChartLane".format(raw_class),
        )

    marks: Dict[str, Any] = {
        "type": mark_type,
        "color": None,
        "size": None,
        "shape": None,
        "angle": None,
        "label": [],
        "detail": [],
        "tooltip": [],
    }
    encodings = first.find("encodings") if first is not None else None
    if encodings is not None:
        for encoding in encodings:
            tag = _local_tag(encoding)
            if tag in ("color", "size", "shape", "angle"):
                target = tag
            elif tag == "text":
                target = "label"
            elif tag == "lod":
                target = "detail"
            elif tag == "tooltip":
                target = "tooltip"
            else:
                continue
            pill = _first_pill(
                encoding.get("column"), ctx, instances, report, where,
            )
            if pill is None:
                continue
            if target == "color" and pill.get("field") == ":Measure Names" and not shelf_has_measure_names:
                # real sheets colour by Measure Names while the measures sit side by side on a shelf: there is no Measure Values
                # plan to colour by, and keeping it makes the compiler fail. Drop it and say so.
                report.add("worksheet", where, "amber", "color_by_measure_names_dropped",
                           "Colour by Measure Names is not supported when Measure Names is not on a shelf; the measures use the default colours")
                continue
            if target in ("label", "detail", "tooltip"):
                marks[target].append(pill)
            else:
                marks[target] = pill

    dual_axis = len(panes) > 1  # per-pane marks are kept in marksCards (sheetextras)
    return marks, dual_axis


def _merged_sorts(view: Any, table: Any, ctx: Dict[str, Any], instances: Dict[str, Dict[str, Dict[str, Any]]],
                  report: Any, where: str) -> List[Dict[str, Any]]:
    """`<sort>` elements plus the forms real files use (computed-sort, shelf-sort-v2, manual-sort): first entry per field wins."""
    sorts = _parse_sorts(view, ctx, instances, report, where)
    seen = {entry["field"] for entry in sorts}
    if table is not None:
        for entry in parse_real_sorts(table, ctx, instances, report, where):
            if entry["field"] not in seen:
                sorts.append(entry)
                seen.add(entry["field"])
    return sorts


def _parse_sorts(
    view: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> List[Dict[str, Any]]:
    result: List[Dict[str, Any]] = []
    if view is None:
        return result

    for sort_el in view.findall("sort"):
        sort_class = sort_el.get("class") or ""
        if sort_class == "natural":
            continue
        target = _first_pill(
            sort_el.get("column"), ctx, instances, report, where,
        )
        if target is None:
            continue
        direction = (sort_el.get("direction") or "asc").lower()

        if sort_class == "computed":
            using = _first_pill(
                sort_el.get("using"), ctx, instances, report, where,
            )
            if using is not None:
                result.append({
                    "field": target["field"],
                    "by": "field",
                    "pill": using,
                    "direction": direction,
                })
        elif sort_class == "alphabetic":
            result.append({
                "field": target["field"],
                "by": "alpha",
                "direction": direction,
            })
        elif sort_class == "manual":
            order = []
            dictionary = sort_el.find("dictionary")
            if dictionary is not None:
                for bucket in dictionary.findall("bucket"):
                    raw = bucket.get("value")
                    if raw is None:
                        raw = bucket.get("name")
                    if raw is None:
                        raw = bucket.text
                    if raw is not None:
                        order.append(_literal(raw))
            result.append({
                "field": target["field"],
                "by": "manual",
                "order": order,
            })
    return result


def _axis(
    refs: List[Dict[str, Optional[str]]],
    rows: List[Dict[str, Optional[str]]],
    columns: List[Dict[str, Optional[str]]],
) -> str:
    row_keys = {(ref.get("ds"), ref.get("instance")) for ref in rows}
    column_keys = {(ref.get("ds"), ref.get("instance")) for ref in columns}
    for ref in refs:
        key = (ref.get("ds"), ref.get("instance"))
        if key in row_keys:
            return "rows"
        if key in column_keys:
            return "columns"
    if rows and not columns:
        return "rows"
    return "columns"


def _parse_reference_lines(
    table: Any,
    rows_refs: List[Dict[str, Optional[str]]],
    columns_refs: List[Dict[str, Optional[str]]],
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> List[Dict[str, Any]]:
    result: List[Dict[str, Any]] = []
    if table is None:
        return result

    for element in table.iter():
        tag = _local_tag(element)
        if tag in ("trend-line", "forecast"):
            code = "trend_line_not_supported" if tag == "trend-line" else "forecast_not_supported"
            report.add(
                "refline", "{}/{}".format(where, tag), "red", code=code,
                message="Tableau {} elements are not supported by ChartLane".format(tag),
            )
            continue
        if tag not in _REFERENCE_KINDS:
            continue

        ref_id = element.get("id") or "refline{}".format(len(result))
        value_expression = element.get("value-column") or ""
        value_refs = parse_shelf(value_expression)
        field = None
        if value_refs:
            field = make_pill(value_refs[0], ctx, instances, report, where)
        axis_expression = element.get("axis-column") or value_expression
        raw_value = element.get("value")
        if raw_value is None:
            raw_value = element.get("constant")
        result.append({
            "id": ref_id,
            "axis": _axis(parse_shelf(axis_expression), rows_refs, columns_refs),
            "kind": _REFERENCE_KINDS[tag],
            "scope": _REFERENCE_SCOPES.get(element.get("scope") or "", "table"),
            "formula": (element.get("formula") or "").upper(),
            "field": field,
            "constant": _constant(raw_value),
            "label": {"computation": "computation", "custom": "custom"}.get(element.get("label-type") or "", "value"),
        })
        report.ensure("refline", "{}/{}".format(where, ref_id))
    return result


def _number_format(raw: str) -> Dict[str, Any]:
    return parse_format(raw) or {"tableau": raw}


def _number_formats(
    table: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    if table is None:
        return result
    for element in table.iter("format"):
        if element.get("attr") != "text-format":
            continue
        pill = _first_pill(element.get("field"), ctx, instances, report, where)
        if pill is not None:
            result[pill["field"]] = _number_format(element.get("value") or "")
    return result


def _parameter_caption(raw: str, params: Dict[str, str]) -> Optional[str]:
    refs = parse_shelf(raw)
    internal = refs[0].get("instance") if refs else None
    if internal:
        for key in (internal, "[{}]".format(internal), raw):
            if key in params:
                return params[key]
        return internal
    return params.get(raw, raw or None)


def _parameters_shown(cards: List[Dict[str, Any]], params: Dict[str, str]) -> List[str]:
    result: List[str] = []
    for card in cards:
        if card.get("type") != "parameter":
            continue
        caption = _parameter_caption(card.get("param") or "", params)
        if caption and caption not in result:
            result.append(caption)
    return result


def _title(el: Any, sheet_name: str) -> str:
    title_el = el.find("./layout-options/title")
    if title_el is not None:
        runs = ["".join(run.itertext()) for run in title_el.iter("run")]
        if runs:
            text = "".join(runs)
            if text:
                return text
        direct = (title_el.text or "").strip()
        if direct:
            return direct
    return sheet_name


def parse_worksheet(el: Any, ctx: Dict[str, Any], report: Any) -> Dict[str, Any]:
    """Parse one worksheet, retaining unsupported parts as report/sheet stubs."""
    name = el.get("name") or ""
    entry_start = len(report.entries)
    instances = collect_instances(el)
    table = el.find("table")
    view = table.find("view") if table is not None else None

    declared: List[str] = []
    if view is not None:
        for datasource in view.findall("./datasources/datasource"):
            internal = datasource.get("name")
            if internal:
                declared.append(internal)
    dependency_ds = [ds for ds in instances if ds and ds != "Parameters"]
    primary = [ds for ds in declared if ds != "Parameters"]
    if not primary:
        primary = list(dependency_ds)
    first_ds = primary[0] if primary else (declared[0] if declared else "")
    datasource_defaulted = False
    if not first_ds and ctx.get("ds_ids"):        # an empty sheet (real files have them): use the workbook's first data source
        first_ds = next(iter(ctx["ds_ids"]))
        datasource_defaulted = True
        report.add("worksheet", name, "amber", "sheet_datasource_defaulted",
                   "The sheet names no data source (it is empty); the first data source of the workbook is used")

    used: List[str] = []
    for ds in primary + dependency_ds:
        if ds not in used:
            used.append(ds)
    blend = None
    secondaries = [d for d in used[1:] if d != first_ds and d in (ctx.get("ds_ids") or {})]
    if secondaries:
        ids = ctx.get("ds_ids") or {}
        blend = {"primary": ids.get(first_ds, first_ds),
                 "secondaries": [{"datasource": ids[d], "links": []} for d in secondaries]}
        report.add("worksheet", name, "amber", code="blend_links_default",
                   message="The sheet blends data sources; the link fields are the same-named dimensions (explicit link fields are not read from the file yet)")

    rows_el = table.find("rows") if table is not None else None
    columns_el = table.find("cols") if table is not None else None
    rows_refs = parse_shelf((rows_el.text if rows_el is not None else "") or "")
    columns_refs = parse_shelf((columns_el.text if columns_el is not None else "") or "")
    rows = _pills(rows_refs, ctx, instances, report, name)
    columns = _pills(columns_refs, ctx, instances, report, name)

    panes = table.findall("./panes/pane") if table is not None else []
    marks, dual_axis = _parse_marks(panes, ctx, instances, report, name,
                                    any(p.get("field") == ":Measure Names" for p in rows + columns))
    labels = label_options(table)
    if labels:
        marks["labelOptions"] = labels
        if labels.get("show") and not marks.get("label"):
            # Tableau's "show mark labels" without a Text encoding labels each mark with the measure(s) on the shelves
            marks["label"] = [dict(p) for p in rows + columns
                              if p.get("agg") not in (None, "NONE") and p.get("field") not in (":Measure Names", ":Measure Values")]

    window = ctx.get("windows", {}).get(name, {}) or {}
    cards = window.get("cards", []) or []
    filter_card_params = {
        card.get("param") for card in cards
        if card.get("type") == "filter" and card.get("param") is not None
    }

    filter_elements: List[Any] = []
    for parent in (view, table):
        if parent is None:
            continue
        for child in parent:
            if _local_tag(child) in ("filter", "datasource-filter"):
                filter_elements.append(child)

    filters: List[Dict[str, Any]] = []
    measure_values: List[Dict[str, Any]] = []
    for filter_el in filter_elements:
        column = filter_el.get("column") or ""
        refs = parse_shelf(column)
        if refs and refs[0].get("instance") == ":Measure Names":
            measure_values.extend(
                measure_names_pills(filter_el, ctx, instances, report, name)
            )
        parsed = parse_filter(filter_el, ctx, instances, report, name)
        if parsed is not None:
            parsed["show"] = column in filter_card_params
            filters.append(parsed)

    totals_el = table.find("totals") if table is not None else None
    totals = {
        "grandRow": _as_bool(totals_el.get("rows")) if totals_el is not None else False,
        "grandColumn": _as_bool(totals_el.get("columns")) if totals_el is not None else False,
        "subtotals": _as_bool(totals_el.get("subtotals")) if totals_el is not None else False,
    }

    reference_lines = _parse_reference_lines(table, rows_refs, columns_refs, ctx, instances, report, name)
    marks_cards = parse_marks_cards(table, ctx, instances, report, name) if table is not None else {}
    trend_lines, forecast = parse_trend_forecast(table, ctx, instances, report, name) if table is not None else ([], None)
    style_attrs = unmapped_style_attrs(table)
    if style_attrs:
        report.add("worksheet", name, "amber", code="style_unmapped",
                   message="Style settings not imported yet: " + ", ".join(style_attrs))
    unsupported: List[str] = []
    for entry in report.entries[entry_start:]:
        code = entry.get("code")
        if entry.get("status") == "red" and code and code not in unsupported:
            unsupported.append(code)
    report.ensure("worksheet", name)

    spec = {
        "name": name,
        "title": _title(el, name),
        "datasource": ctx.get("ds_ids", {}).get(first_ds, first_ds or ""),
        "hidden": _as_bool(window.get("hidden")),
        "rows": rows,
        "columns": columns,
        "marks": marks,
        "filters": filters,
        "measureValues": measure_values,
        "sort": _merged_sorts(view, table, ctx, instances, report, name),
        "totals": totals,
        "format": _number_formats(table, ctx, instances, report, name),
        "referenceLines": reference_lines,
        "dualAxis": dual_axis,
        "parametersShown": _parameters_shown(cards, ctx.get("params", {})),
        "unsupported": unsupported,
    }
    if blend:
        spec["blend"] = blend
    if marks_cards:
        spec["marksCards"] = marks_cards
    if trend_lines:
        spec["trendLines"] = trend_lines
    if forecast:
        spec["forecast"] = forecast
    return spec
