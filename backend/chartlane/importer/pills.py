# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Resolve Tableau column instances into ChartLane pills."""

from typing import Any, Dict, Optional

from .shelves import decode_instance, parse_shelf


_AGGREGATIONS = {
    "Sum": "SUM",
    "Avg": "AVG",
    "Min": "MIN",
    "Max": "MAX",
    "Count": "COUNT",
    "CountD": "COUNTD",
    "Median": "MEDIAN",
    "Attribute": "ATTR",
}
_NO_AGGREGATION = {"None", "User", "InOut"}
_PASSTHROUGH_AGGREGATIONS = {"Stdev", "Stdevp", "Var", "Varp"}
_DATE_PARTS = {
    "Year": "year",
    "Quarter": "quarter",
    "Month": "month",
    "Day": "day",
    "Week": "week",
    "Weekday": "weekday",
    "Hour": "hour",
    "Minute": "minute",
    "Second": "second",
}
_TRUNC_PARTS = {
    "Year": "year",
    "Quarter": "quarter",
    "Month": "month",
    "Week": "week",
    "Day": "day",
    "Hour": "hour",
    "Minute": "minute",
}
_TABLE_CALC_TYPES = {
    "CumTotal": "running_total",
    "Diff": "difference",
    "PctDiff": "percent_difference",
    "PctTotal": "percent_of_total",
    "Rank": "rank",
    "Percentile": "percentile",
    "MovingCalc": "moving_average",
    "MovingAverage": "moving_average",
    "Index": "index",
}
_ORDERING_TYPES = {
    "Columns": "table_across",
    "Rows": "table_down",
    "ColumnsInPane": "pane_across",
    "RowsInPane": "pane_down",
    "CellInPane": "cell",
}


def _unbracket(value: Optional[str]) -> str:
    text = value or ""
    if len(text) >= 2 and text[0] == "[" and text[-1] == "]":
        return text[1:-1].replace("]]", "]")
    return text


def _field_name(ctx: Dict[str, Any], ds: str, column: str) -> str:
    names = ctx.get("field_names", {}).get(ds, {})
    return names.get(column, column)


def collect_instances(ws_el: Any) -> Dict[str, Dict[str, Dict[str, Any]]]:
    """Collect every column instance in the worksheet, grouped by datasource."""
    result: Dict[str, Dict[str, Dict[str, Any]]] = {}
    for dependencies in ws_el.iter("datasource-dependencies"):
        ds = dependencies.get("datasource") or ""
        sheet_instances = result.setdefault(ds, {})
        for element in dependencies.findall("column-instance"):
            name = _unbracket(element.get("name"))
            sheet_instances[name] = {
                "column": _unbracket(element.get("column")),
                "derivation": element.get("derivation") or "None",
                "type": element.get("type"),
                "table_calc": element.find("table-calc"),
            }
    return result


def _discrete(instance: str, instance_type: Optional[str]) -> bool:
    code = instance.rsplit(":", 1)[-1]
    if code in ("nk", "ok"):
        return True
    if code == "qk":
        return False
    return instance_type in ("nominal", "ordinal")


def _addressing_fields(
    table_calc: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    default_ds: str,
) -> list:
    fields = []
    for order in table_calc.findall("order"):
        expression = order.get("field") or ""
        refs = parse_shelf(expression)
        if not refs:
            if expression:
                fields.append(_field_name(ctx, default_ds, _unbracket(expression)))
            continue
        for ref in refs:
            ds = ref.get("ds") or default_ds
            instance = _unbracket(ref.get("instance"))
            info = instances.get(ds, {}).get(instance)
            if info is None:
                info = decode_instance(instance)
            column = info.get("column") if info is not None else instance
            fields.append(_field_name(ctx, ds, column or instance))
    return fields


def _table_calc_aggregation(value: str) -> str:
    if value in _NO_AGGREGATION:
        return "NONE"
    return _AGGREGATIONS.get(value, value.upper())


def _make_table_calc(
    element: Any,
    quick: Optional[str],
    pill_agg: str,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
    ds: str,
) -> Optional[Dict[str, Any]]:
    if element is None:
        if quick is None:
            return None
        mapped = _TABLE_CALC_TYPES.get(quick)
        if mapped is None:
            report.add(
                "worksheet", where, "amber", code="table_calc_unmapped",
                message="Unmapped quick table calculation: {}".format(quick),
            )
            return {"raw": {"type": quick}}
        result: Dict[str, Any] = {"type": mapped}
        if pill_agg != "NONE":
            result["agg"] = pill_agg
        return result

    result = {}
    raw = dict(element.attrib)
    unmapped = []

    calc_type = element.get("type")
    if calc_type:
        mapped = _TABLE_CALC_TYPES.get(calc_type)
        if mapped is None:
            unmapped.append("type={}".format(calc_type))
        else:
            result["type"] = mapped

    aggregation = element.get("aggregation")
    if aggregation:
        result["agg"] = _table_calc_aggregation(aggregation)

    ordering = element.get("ordering-type")
    if ordering == "Field":
        result["computeUsing"] = "fields"
        result["fields"] = _addressing_fields(element, ctx, instances, ds)
    elif ordering:
        mapped_ordering = _ORDERING_TYPES.get(ordering)
        if mapped_ordering is None:
            unmapped.append("ordering-type={}".format(ordering))
        else:
            result["computeUsing"] = mapped_ordering

    relative_to = element.get("relative-to")
    if relative_to is not None:
        result["relativeTo"] = relative_to

    known_attributes = {"type", "aggregation", "ordering-type", "relative-to"}
    unmapped.extend("attribute={}".format(key) for key in raw if key not in known_attributes)
    if unmapped:
        result["raw"] = raw
        report.add(
            "worksheet", where, "amber", code="table_calc_unmapped",
            message="Unmapped table calculation: {}".format(", ".join(unmapped)),
        )
    return result


def make_pill(
    ref: Dict[str, Optional[str]],
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Optional[Dict[str, Any]]:
    """Build a ChartLane pill, reporting unsupported derivations and table calcs."""
    ds = ref.get("ds") or ""
    instance = _unbracket(ref.get("instance"))

    if instance in (":Measure Names", ":Measure Values"):
        return {
            "field": instance,
            "agg": "NONE",
            "discrete": instance == ":Measure Names",
            "date": None,
            "tableCalc": None,
            "alias": None,
        }

    decoded = decode_instance(instance)
    info = instances.get(ds, {}).get(instance)
    if info is None:
        info = decoded
    if info is None:
        report.add(
            "worksheet", where, "red", code="unknown_derivation",
            message="Cannot resolve column instance [{}].[{}]".format(ds, instance),
        )
        return None

    column = info.get("column") or (decoded or {}).get("column") or ""
    derivation = info.get("derivation") or (decoded or {}).get("derivation") or "None"
    agg = "NONE"
    date = None

    if derivation in _NO_AGGREGATION:
        pass
    elif derivation in _AGGREGATIONS:
        agg = _AGGREGATIONS[derivation]
    elif derivation in _DATE_PARTS:
        date = {"part": _DATE_PARTS[derivation], "mode": "part"}
    elif derivation.endswith("-Trunc") and derivation[:-6] in _TRUNC_PARTS:
        date = {"part": _TRUNC_PARTS[derivation[:-6]], "mode": "trunc"}
    elif derivation in _PASSTHROUGH_AGGREGATIONS:
        agg = derivation.upper()
        report.add(
            "worksheet", where, "amber", code="agg_passthrough",
            message="Aggregation {} passed through as {}".format(derivation, agg),
        )
    else:
        report.add(
            "worksheet", where, "red", code="unknown_derivation",
            message="Unknown derivation {!r} for [{}].[{}]".format(derivation, ds, instance),
        )
        return None

    instance_type = info.get("type") or (decoded or {}).get("type")
    quick = (decoded or {}).get("quick")
    table_calc = _make_table_calc(
        info.get("table_calc"), quick, agg, ctx, instances, report, where, ds,
    )
    return {
        "field": _field_name(ctx, ds, column),
        "agg": agg,
        "discrete": _discrete(instance, instance_type),
        "date": date,
        "tableCalc": table_calc,
        "alias": None,
    }
