# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export ChartLane worksheets as the Tableau worksheet XML read by the importer."""

import math
from typing import Any, Dict, List, Optional, Tuple

from lxml import etree

from . import filters, pills


Element = etree._Element

_MARK_CLASSES = {
    "automatic": "Automatic",
    "bar": "Bar",
    "line": "Line",
    "area": "Area",
    "circle": "Circle",
    "square": "Square",
    "shape": "Shape",
    "text": "Text",
    "pie": "Pie",
    "gantt": "GanttBar",
    "map": "Map",
}
_REFERENCE_TAGS = {
    "line": "reference-line",
    "band": "reference-band",
    "distribution": "reference-distribution",
}
_SCOPES = {"table": "per-table", "pane": "per-pane", "cell": "per-cell"}
_LABEL_TYPES = {"value": "value", "computation": "computation", "custom": "custom"}


def _bool_text(value: Any) -> str:
    if isinstance(value, str):
        return "true" if value.strip().lower() in ("true", "1", "yes") else "false"
    return "true" if bool(value) else "false"


def _valid_pill(pill: Any) -> bool:
    return isinstance(pill, dict) and bool(pill.get("field"))


def _literal(value: Any) -> str:
    if isinstance(value, str):
        return '"{}"'.format(value.replace('"', '""'))
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float) and math.isfinite(value):
        return repr(value)
    return '"{}"'.format(str(value).replace('"', '""'))


def _marks_pills(marks: Any) -> List[Dict[str, Any]]:
    if not isinstance(marks, dict):
        return []
    result: List[Dict[str, Any]] = []
    for key in ("color", "size", "shape", "angle"):
        pill = marks.get(key)
        if _valid_pill(pill):
            result.append(pill)
    for key in ("label", "detail", "tooltip"):
        for pill in marks.get(key) or []:
            if _valid_pill(pill):
                result.append(pill)
    return result


def _card_marks(card: Any) -> Dict[str, Any]:
    if isinstance(card, str):
        return {"type": card}
    if not isinstance(card, dict):
        return {}
    nested = card.get("marks")
    if isinstance(nested, dict):
        return nested
    if "type" not in card:
        for key in ("mark", "markType"):
            if key in card:
                result = dict(card)
                result["type"] = card[key]
                return result
    return card


def _all_pills(sheet: Dict[str, Any]) -> List[Dict[str, Any]]:
    result = [
        pill
        for pill in list(sheet.get("rows") or []) + list(sheet.get("columns") or [])
        if _valid_pill(pill)
    ]
    result.extend(_marks_pills(sheet.get("marks")))
    cards = sheet.get("marksCards")
    if isinstance(cards, dict):
        for card in cards.values():
            result.extend(_marks_pills(_card_marks(card)))
    for flt in sheet.get("filters") or []:
        if not isinstance(flt, dict):
            continue
        if _valid_pill(flt.get("field")):
            result.append(flt["field"])
        top = flt.get("top")
        if isinstance(top, dict) and _valid_pill(top.get("by")):
            result.append(top["by"])
    for sort in sheet.get("sort") or []:
        if isinstance(sort, dict) and _valid_pill(sort.get("pill")):
            result.append(sort["pill"])
    for reference in sheet.get("referenceLines") or []:
        if isinstance(reference, dict) and _valid_pill(reference.get("field")):
            result.append(reference["field"])
    result.extend(
        pill for pill in sheet.get("measureValues") or [] if _valid_pill(pill)
    )
    return result


def _find_pill(known: List[Dict[str, Any]], field: Any) -> Optional[Dict[str, Any]]:
    for pill in known:
        if pill.get("field") == field:
            return pill
    return None


def _axis_pill(
    rows: List[Dict[str, Any]], columns: List[Dict[str, Any]], field: Any
) -> Tuple[Optional[Dict[str, Any]], str]:
    for pill in rows:
        if isinstance(pill, dict) and pill.get("field") == field:
            return pill, "rows"
    for pill in columns:
        if isinstance(pill, dict) and pill.get("field") == field:
            return pill, "columns"
    return None, ""


class _Instances:
    """Collect column instances once while retaining their first definition."""

    def __init__(self, ctx: Any, ds_id: str, dependencies: Element) -> None:
        self.ctx = ctx
        self.ds_id = ds_id
        self.dependencies = dependencies
        self.seen = set()

    def add(self, pill: Any) -> Optional[str]:
        if not _valid_pill(pill):
            return None
        name, nodes = pills.pill_instance(self.ctx, self.ds_id, pill)
        if name not in self.seen:
            self.seen.add(name)
            for node in nodes:
                self.dependencies.append(node)
        return name

    def ref(self, pill: Any) -> Optional[str]:
        if self.add(pill) is None:
            return None
        return pills.pill_ref(self.ctx, self.ds_id, pill)

    def axis_ref(self, pill: Any) -> Optional[str]:
        name = self.add(pill)
        if name is None:
            return None
        return "[{}].[{}]".format(self.ctx.ds_internal[self.ds_id], name)


def _calculation_columns(ctx: Any, ds_id: str, dependencies: Element) -> None:
    for calc in ctx.workbook.get("calcs") or []:
        if calc.get("datasource") != ds_id:
            continue
        internal = ctx.calc_internal.get((ds_id, calc.get("name")))
        if internal is None:
            continue
        column = etree.SubElement(dependencies, "column")
        column.set("caption", str(calc.get("name") or ""))
        column.set(
            "datatype", str(calc.get("datatype") or calc.get("dataType") or "real")
        )
        column.set("name", "[{}]".format(internal))
        column.set("role", str(calc.get("role") or "measure"))
        column.set("type", str(calc.get("type") or "quantitative"))
        calculation = etree.SubElement(column, "calculation")
        calculation.set("class", "tableau")
        calculation.set(
            "formula", ctx.internal_formula(ds_id, str(calc.get("formula") or ""))
        )


def _write_pane(
    parent: Element,
    instances: _Instances,
    marks: Any,
    where: str,
    pane_id: Optional[str] = None,
    axis: Optional[Tuple[str, str]] = None,
    suppress_mark: bool = False,
) -> Element:
    pane = etree.SubElement(parent, "pane")
    if pane_id is not None:
        pane.set("id", pane_id)
    if axis is not None:
        pane.set(axis[0], axis[1])
    marks = marks if isinstance(marks, dict) else {}
    mark_type = str(marks.get("type") or "automatic").lower()
    mark_class = _MARK_CLASSES.get(mark_type)
    if mark_class is not None and not suppress_mark:
        etree.SubElement(pane, "mark").set("class", mark_class)
    elif mark_class is None and not suppress_mark:
        instances.ctx.note(
            "worksheet", where, "red", "not_exported",
            "Unsupported worksheet mark type: {}".format(mark_type),
        )

    encodings = etree.Element("encodings")

    def encoding(tag: str, pill: Any) -> None:
        reference = instances.ref(pill) if _valid_pill(pill) else None
        if reference:
            etree.SubElement(encodings, tag).set("column", reference)

    for tag, key in (("color", "color"), ("size", "size"),
                     ("shape", "shape"), ("angle", "angle")):
        encoding(tag, marks.get(key))
    for tag, key in (("text", "label"), ("lod", "detail"), ("tooltip", "tooltip")):
        for pill in marks.get(key) or []:
            encoding(tag, pill)
    if len(encodings):
        pane.append(encodings)
    return pane


def worksheet_element(ctx: Any, name: str, sheet: Dict[str, Any]) -> Element:
    """Return one worksheet element, omitting features ChartLane cannot represent."""
    ds_id = sheet["datasource"]
    internal_ds = ctx.ds_internal[ds_id]
    unsupported = list(sheet.get("unsupported") or [])
    for code in unsupported:
        ctx.note(
            "worksheet", name, "red", "not_exported",
            "Worksheet feature is not exported: {}".format(code),
        )

    worksheet = etree.Element("worksheet")
    worksheet.set("name", name)
    title = sheet.get("title", name)
    if title != name:
        layout = etree.SubElement(worksheet, "layout-options")
        title_el = etree.SubElement(layout, "title")
        etree.SubElement(title_el, "run").text = str(title)

    table = etree.SubElement(worksheet, "table")
    view = etree.SubElement(table, "view")
    datasources = etree.SubElement(view, "datasources")
    etree.SubElement(datasources, "datasource").set("name", internal_ds)
    dependencies = etree.SubElement(view, "datasource-dependencies")
    dependencies.set("datasource", internal_ds)
    _calculation_columns(ctx, ds_id, dependencies)
    instances = _Instances(ctx, ds_id, dependencies)
    known = _all_pills(sheet)
    for pill in known:
        instances.add(pill)

    for flt in sheet.get("filters") or []:
        element = filters.filter_element(ctx, ds_id, flt)
        if element is not None:
            view.append(element)
    measure_values = list(sheet.get("measureValues") or [])
    if measure_values:
        try:
            view.append(filters.measure_names_filter(ctx, ds_id, measure_values))
        except (KeyError, TypeError, ValueError) as exc:
            ctx.note(
                "worksheet", name, "red", "not_exported",
                "Cannot export Measure Names filter: {}".format(exc),
            )

    for entry in sheet.get("sort") or []:
        if not isinstance(entry, dict):
            continue
        field = entry.get("field")
        target = _find_pill(known, field)
        if target is None and field:
            target = {"field": field, "agg": "NONE", "discrete": True}
        column = instances.ref(target)
        if not column:
            ctx.note("worksheet", name, "red", "not_exported", "Sort target is missing")
            continue
        by = entry.get("by")
        if by == "field" and _valid_pill(entry.get("pill")):
            using = instances.ref(entry["pill"])
            if using:
                sort = etree.SubElement(view, "sort")
                sort.set("class", "computed")
                sort.set("column", column)
                sort.set("using", using)
                sort.set("direction", str(entry.get("direction") or "asc").lower())
        elif by in ("alpha", "manual"):
            sort = etree.SubElement(view, "sort")
            sort.set("class", "alphabetic" if by == "alpha" else "manual")
            sort.set("column", column)
            if by == "alpha":
                sort.set("direction", str(entry.get("direction") or "asc").lower())
            else:
                dictionary = etree.SubElement(sort, "dictionary")
                for value in entry.get("order") or []:
                    etree.SubElement(dictionary, "bucket").set("value", _literal(value))
        elif by != "field":
            ctx.note(
                "worksheet", name, "red", "not_exported",
                "Unsupported sort specification: {}".format(by),
            )
    etree.SubElement(view, "aggregation").set("value", "true")

    style = etree.SubElement(table, "style")
    marks = sheet.get("marks") or {}
    labels = marks.get("labelOptions") if isinstance(marks, dict) else None
    if isinstance(labels, dict):
        rule = etree.SubElement(style, "style-rule")
        rule.set("element", "mark")
        for attr, key in (("mark-labels-show", "show"), ("mark-labels-cull", "cull")):
            if key in labels:
                fmt = etree.SubElement(rule, "format")
                fmt.set("attr", attr)
                fmt.set("value", _bool_text(labels[key]))
        for key in labels:
            if key not in ("show", "cull"):
                ctx.note(
                    "worksheet", name, "red", "not_exported",
                    "Unsupported mark-label option: {}".format(key),
                )
    formats = sheet.get("format") or {}
    if formats:
        rule = etree.SubElement(style, "style-rule")
        rule.set("element", "table")
        for field, spec in formats.items():
            raw = spec.get("tableau") if isinstance(spec, dict) else spec
            if raw is None:
                continue
            pill = _find_pill(known, field)
            if pill is None:
                pill = {"field": field, "agg": "NONE", "discrete": False}
            reference = instances.ref(pill)
            if reference:
                fmt = etree.SubElement(rule, "format")
                fmt.set("attr", "text-format")
                fmt.set("field", reference)
                fmt.set("value", str(raw))

    totals = sheet.get("totals") or {}
    totals_el = etree.SubElement(table, "totals")
    for attr, key in (("rows", "grandRow"), ("columns", "grandColumn"),
                      ("subtotals", "subtotals")):
        totals_el.set(attr, _bool_text(totals.get(key)))

    rows = list(sheet.get("rows") or [])
    columns = list(sheet.get("columns") or [])
    for index, reference in enumerate(sheet.get("referenceLines") or []):
        if not isinstance(reference, dict):
            continue
        tag = _REFERENCE_TAGS.get(reference.get("kind"), "reference-line")
        element = etree.SubElement(table, tag)
        value_ref = instances.ref(reference.get("field"))
        axis_name = "rows" if reference.get("axis") == "rows" else "columns"
        axis_pills = rows if axis_name == "rows" else columns
        axis_ref = pills.shelf_text(ctx, ds_id, axis_pills) if axis_pills else ""
        axis_ref = axis_ref or value_ref
        if axis_ref:
            element.set("axis-column", axis_ref)
        scope = reference.get("scope") or "table"
        element.set("scope", _SCOPES.get(scope, str(scope)))
        element.set("formula", str(reference.get("formula") or "").lower())
        if value_ref:
            element.set("value-column", value_ref)
        element.set("id", str(reference.get("id") or "refline{}".format(index)))
        label = reference.get("label") or "value"
        element.set("label-type", _LABEL_TYPES.get(label, "value"))
        if reference.get("constant") is not None:
            constant = reference["constant"]
            element.set("value", repr(constant) if isinstance(constant, float) else str(constant))

    pane_root = etree.SubElement(table, "panes")
    cards = sheet.get("marksCards")
    suppress_mark = "mark_unsupported" in unsupported
    if isinstance(cards, dict) and cards:
        emitted = 0
        for number, (key, card) in enumerate(cards.items(), 1):
            pill, location = _axis_pill(rows, columns, key)
            axis_ref = instances.axis_ref(pill) if pill is not None else None
            if axis_ref is None:
                ctx.note(
                    "worksheet", name, "red", "not_exported",
                    "Marks card has no shelf measure: {}".format(key),
                )
                continue
            axis_attr = "y-axis-name" if location == "rows" else "x-axis-name"
            pane_marks = marks if emitted == 0 else _card_marks(card)
            _write_pane(
                pane_root, instances, pane_marks, name, str(number),
                (axis_attr, axis_ref), suppress_mark and emitted == 0,
            )
            emitted += 1
        if not emitted:
            _write_pane(pane_root, instances, marks, name, suppress_mark=suppress_mark)
    else:
        _write_pane(pane_root, instances, marks, name, suppress_mark=suppress_mark)
    if sheet.get("dualAxis") and len(pane_root) == 1:
        etree.SubElement(pane_root, "pane").set("id", "2")

    for tag, shelf in (("rows", rows), ("cols", columns)):
        element = etree.SubElement(table, tag)
        text = pills.shelf_text(ctx, ds_id, shelf)
        if text:
            element.text = text
    return worksheet
