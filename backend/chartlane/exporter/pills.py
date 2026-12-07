# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export ChartLane pills as Tableau column instances and shelf expressions."""

from typing import Any, Dict, List, Optional, Tuple

from lxml import etree


# ChartLane aggregation -> (instance prefix, Tableau derivation).
_AGGREGATIONS = {
    "SUM": ("sum", "Sum"),
    "AVG": ("avg", "Avg"),
    "MIN": ("min", "Min"),
    "MAX": ("max", "Max"),
    "COUNT": ("cnt", "Count"),
    "COUNTD": ("ctd", "CountD"),
    "MEDIAN": ("med", "Median"),
    "ATTR": ("attr", "Attribute"),
    "STDEV": ("std", "Stdev"),
    "STDEVP": ("stp", "Stdevp"),
    "VAR": ("var", "Var"),
    "VARP": ("vrp", "Varp"),
}

_DATE_PARTS = {
    "year": ("yr", "Year"),
    "quarter": ("qr", "Quarter"),
    "month": ("mn", "Month"),
    "day": ("dy", "Day"),
    "week": ("wk", "Week"),
    "weekday": ("wd", "Weekday"),
    "hour": ("hr", "Hour"),
    "minute": ("mi", "Minute"),
    "second": ("sc", "Second"),
}

_DATE_TRUNCATIONS = {
    "year": ("tyr", "Year-Trunc"),
    "quarter": ("tqr", "Quarter-Trunc"),
    "month": ("tmn", "Month-Trunc"),
    "week": ("twk", "Week-Trunc"),
    "day": ("tdy", "Day-Trunc"),
    "hour": ("thr", "Hour-Trunc"),
    "minute": ("tmi", "Minute-Trunc"),
}

_QUICK_PREFIXES = {
    "percent_of_total": "pcto",
    "running_total": "cum",
    "difference": "diff",
    "percent_difference": "pcdf",
    "rank": "rank",
    "percentile": "pctl",
    "moving_average": "mavg",
    "index": "idx",
}

_TABLE_CALC_TYPES = {
    "running_total": "CumTotal",
    "difference": "Diff",
    "percent_difference": "PctDiff",
    "percent_of_total": "PctTotal",
    "rank": "Rank",
    "percentile": "Percentile",
    "moving_average": "MovingCalc",
    "index": "Index",
}

_ORDERING_TYPES = {
    "table_across": "Columns",
    "table_down": "Rows",
    "pane_across": "ColumnsInPane",
    "pane_down": "RowsInPane",
    "cell": "CellInPane",
    "fields": "Field",
}

_TYPE_NAMES = {
    "nk": "nominal",
    "ok": "ordinal",
    "qk": "quantitative",
}


def _note(ctx: Any, name: str, message: str) -> None:
    ctx.note("worksheet", name, "amber", "not_exported", message)


def _column_name(ctx: Any, ds_id: str, field: str) -> Tuple[str, bool]:
    """Return the Tableau column name and whether it is a calculation."""
    if field in ctx.physical.get(ds_id, set()):
        return field, False
    internal = ctx.calc_internal.get((ds_id, field))
    if internal is not None:
        return internal, True
    return field, False


def _derivation(
    ctx: Any,
    pill: Dict[str, Any],
    calculated: bool,
) -> Tuple[str, str]:
    field = str(pill.get("field") or "")
    date = pill.get("date")
    if isinstance(date, dict) and date:
        mode = date.get("mode")
        table = _DATE_PARTS if mode == "part" else _DATE_TRUNCATIONS
        encoded = table.get(date.get("part")) if mode in ("part", "trunc") else None
        if encoded is not None:
            return encoded
        _note(
            ctx,
            field,
            "Unsupported date derivation: part={!r}, mode={!r}".format(
                date.get("part"), mode
            ),
        )

    agg = str(pill.get("agg") or "NONE").upper()
    if agg == "NONE":
        return ("usr", "User") if calculated else ("none", "None")
    encoded_agg = _AGGREGATIONS.get(agg)
    if encoded_agg is not None:
        return encoded_agg

    _note(ctx, field, "Unsupported pill aggregation: {}".format(agg))
    return ("usr", "User") if calculated else ("none", "None")


def _encode_pill(
    ctx: Any,
    ds_id: str,
    pill: Dict[str, Any],
) -> Tuple[str, Optional[str], str, str]:
    """Return instance name, column, derivation, and instance type code."""
    field = str(pill.get("field") or "")
    type_code = "nk" if pill.get("discrete") else "qk"
    if field in (":Measure Names", ":Measure Values"):
        return field, None, "None", type_code

    column, calculated = _column_name(ctx, ds_id, field)
    prefix, derivation = _derivation(ctx, pill, calculated)

    quick = None
    table_calc = pill.get("tableCalc")
    if isinstance(table_calc, dict):
        quick = _QUICK_PREFIXES.get(table_calc.get("type"))

    parts = [prefix, column, type_code]
    if quick is not None:
        parts.insert(0, quick)
    return ":".join(parts), column, derivation, type_code


def _xml_text(value: Any) -> str:
    return value if isinstance(value, str) else str(value)


def _table_calc_aggregation(value: Any) -> str:
    text = _xml_text(value)
    upper = text.upper()
    if upper == "NONE":
        return "None"
    encoded = _AGGREGATIONS.get(upper)
    return encoded[1] if encoded is not None else text


def _addressing_ref(ctx: Any, ds_id: str, field: str) -> str:
    """Build a decodable instance reference for a table-calc addressing field."""
    pill = {
        "field": field,
        "agg": "NONE",
        "discrete": True,
        "date": None,
        "tableCalc": None,
    }
    return pill_ref(ctx, ds_id, pill)


def _table_calc_element(
    ctx: Any,
    ds_id: str,
    table_calc: Dict[str, Any],
    where: str,
) -> Any:
    element = etree.Element("table-calc")
    raw = table_calc.get("raw")

    # When the importer retained raw attributes, emitting exactly those
    # attributes also retains its diagnostics and partially decoded values.
    if isinstance(raw, dict) and raw:
        for key, value in raw.items():
            element.set(str(key), _xml_text(value))
    else:
        if "agg" in table_calc:
            element.set(
                "aggregation", _table_calc_aggregation(table_calc.get("agg"))
            )

        compute = table_calc.get("computeUsing")
        if compute is not None:
            ordering = _ORDERING_TYPES.get(compute)
            if ordering is None:
                ordering = _xml_text(compute)
                _note(
                    ctx,
                    where,
                    "Unsupported table calculation addressing: {}".format(ordering),
                )
            element.set("ordering-type", ordering)

        calc_type = table_calc.get("type")
        if calc_type is not None:
            encoded_type = _TABLE_CALC_TYPES.get(calc_type)
            if encoded_type is None:
                encoded_type = _xml_text(calc_type)
                _note(
                    ctx,
                    where,
                    "Unsupported table calculation type: {}".format(encoded_type),
                )
            element.set("type", encoded_type)

        if table_calc.get("relativeTo") is not None:
            element.set("relative-to", _xml_text(table_calc["relativeTo"]))

    if table_calc.get("computeUsing") == "fields":
        for field in table_calc.get("fields") or []:
            order = etree.SubElement(element, "order")
            order.set("field", _addressing_ref(ctx, ds_id, str(field)))
    return element


def pill_instance(
    ctx: Any,
    ds_id: str,
    pill: Dict[str, Any],
) -> Tuple[str, List[Any]]:
    """Encode one pill and return its instance name and column-instance nodes."""
    name, column, derivation, type_code = _encode_pill(ctx, ds_id, pill)
    if column is None:
        return name, []

    element = etree.Element("column-instance")
    element.set("column", "[{}]".format(column))
    element.set("derivation", derivation)
    element.set("name", "[{}]".format(name))
    element.set("pivot", "key")
    element.set("type", _TYPE_NAMES[type_code])

    table_calc = pill.get("tableCalc")
    if isinstance(table_calc, dict):
        element.append(_table_calc_element(ctx, ds_id, table_calc, name))
    elif table_calc is not None:
        _note(ctx, name, "Unsupported table calculation value; pill retained")
    return name, [element]


def pill_ref(ctx: Any, ds_id: str, pill: Dict[str, Any]) -> str:
    """Return a fully qualified Tableau shelf reference for a ChartLane pill."""
    instance, _, _, _ = _encode_pill(ctx, ds_id, pill)
    if instance == ":Measure Values":
        instance = "Multiple Values"
    return "[{}].[{}]".format(ctx.ds_internal[ds_id], instance)


def shelf_text(ctx: Any, ds_id: str, pills: List[Dict[str, Any]]) -> str:
    """Serialize pills in shelf order using Tableau's shelf expression shape."""
    pill_list = list(pills or [])
    if not pill_list:
        return ""

    refs = [pill_ref(ctx, ds_id, pill) for pill in pill_list]
    pieces = [refs[0]]
    for pill, ref in zip(pill_list[1:], refs[1:]):
        pieces.append(" * " if pill.get("discrete") else " + ")
        pieces.append(ref)
    return "({})".format("".join(pieces))
