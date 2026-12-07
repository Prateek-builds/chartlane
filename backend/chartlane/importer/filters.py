# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Convert Tableau worksheet filters into ChartLane filter specifications."""

import re
from typing import Any, Dict, List, Optional, Tuple

from .pills import make_pill
from .shelves import parse_shelf


_INTEGER_RE = re.compile(r"[+-]?\d+$")
_FLOAT_RE = re.compile(
    r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$"
)
_ORDER_RE = re.compile(r"^\s*([A-Za-z]+)\s*\(\s*\[([^\]]+)\]\s*\)\s*$")
_ORDER_INSTANCES = {
    "SUM": "sum",
    "AVG": "avg",
    "MIN": "min",
    "MAX": "max",
    "COUNT": "cnt",
    "COUNTD": "ctd",
    "MEDIAN": "med",
    "ATTR": "attr",
    "STDEV": "std",
    "STDEVP": "stp",
    "VAR": "var",
    "VARP": "vrp",
}
_CATEGORICAL_FUNCTIONS = {"union", "member", "except", "level-members"}


def _literal(text: Optional[str]) -> Any:
    """Convert a Tableau literal to its ChartLane JSON value."""
    if text is None:
        return None
    value = text.strip()
    if len(value) >= 2 and value[0] == "#" and value[-1] == "#":
        date = value[1:-1].strip()
        return re.split(r"[ T]", date, maxsplit=1)[0]
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("\"", "'"):
        quote = value[0]
        return value[1:-1].replace(quote * 2, quote)
    lowered = value.lower()
    if lowered == "true":
        return True
    if lowered == "false":
        return False
    if _INTEGER_RE.fullmatch(value):
        return int(value)
    if _FLOAT_RE.fullmatch(value):
        return float(value)
    return value


def _categorical_values(root: Any) -> Tuple[List[Any], bool]:
    function = root.get("function") if root is not None else None
    exclude = function in ("except", "level-members")
    values: List[Any] = []
    if root is not None:
        for node in root.iter("groupfilter"):
            if node.get("function") == "member" and node.get("member") is not None:
                values.append(_literal(node.get("member")))
    return values, exclude


def _parameter_caption(raw: str, ctx: Dict[str, Any]) -> Optional[str]:
    refs = parse_shelf(raw)
    if len(refs) != 1 or refs[0].get("ds") != "Parameters":
        return None
    internal = refs[0].get("instance") or ""
    params = ctx.get("params", {})
    for key in (internal, "[{}]".format(internal), raw):
        if key in params:
            return params[key]
    return internal


def _order_pill(
    expression: str,
    ds: str,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Optional[Dict[str, Any]]:
    match = _ORDER_RE.fullmatch(expression or "")
    if match is None:
        return None
    aggregation, field = match.groups()
    code = _ORDER_INSTANCES.get(aggregation.upper())
    if code is None:
        return None
    ref = {"ds": ds, "instance": "{}:{}:qk".format(code, field)}
    return make_pill(ref, ctx, instances, report, where)


def _top_spec(
    root: Any,
    ds: str,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Optional[Dict[str, Any]]:
    order = next(
        (node for node in root.iter("groupfilter") if node.get("function") == "order"),
        None,
    )
    if order is None:
        return None
    by = _order_pill(
        order.get("expression") or "", ds, ctx, instances, report, where,
    )
    if by is None:
        return None

    raw_count = root.get("count") or ""
    caption = _parameter_caption(raw_count, ctx)
    result: Dict[str, Any] = {}
    if caption is not None:
        result["nParam"] = caption
    else:
        count = _literal(raw_count)
        if isinstance(count, bool) or not isinstance(count, (int, float)):
            return None
        result["n"] = int(count)

    direction = (root.get("end") or "top").lower()
    if direction not in ("top", "bottom"):
        return None
    result["by"] = by
    result["direction"] = direction
    return result


def _relative_spec(el: Any) -> Dict[str, Any]:
    first = int(el.get("first-period") or "0")
    last_period = int(el.get("last-period") or "0")
    include_current = first <= 0 <= last_period

    past_end = min(last_period, -1)
    past_count = max(0, past_end - first + 1)
    next_start = max(first, 1)
    next_count = max(0, last_period - next_start + 1)

    return {
        "unit": (el.get("period-type") or "day").lower(),
        "last": past_count + (1 if include_current else 0),
        "next": next_count,
        "anchor": el.get("anchor") or "today",
        "includeCurrent": include_current,
    }


def _red(report: Any, name: str, code: str, message: str) -> None:
    report.add("filter", name, "red", code=code, message=message)


def parse_filter(
    el: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> Optional[Dict[str, Any]]:
    """Parse one filter, returning ``None`` for unsupported or special filters."""
    column = el.get("column") or ""
    refs = parse_shelf(column)
    ref = refs[0] if refs else None
    pill = make_pill(ref, ctx, instances, report, where) if ref is not None else None

    if pill is None:
        fallback = (ref or {}).get("instance") or column or "unknown"
        name = "{}/{}".format(where, fallback)
        _red(report, name, "unknown_derivation", "Cannot resolve the filter column")
        return None

    name = "{}/{}".format(where, pill["field"])
    if ref is not None and ref.get("instance") == ":Measure Names":
        report.add(
            "filter", name, "green", code="measure_names_filter",
            message="Measure Names filter supplies the sheet's measureValues",
        )
        return None

    context = (el.get("context") or "").lower() == "true"
    filter_class = el.get("class") or ""
    result: Dict[str, Any] = {"field": pill, "kind": "", "context": context}

    if filter_class == "relative-date":
        result["kind"] = "relative_date"
        result["relative"] = _relative_spec(el)

    elif filter_class == "quantitative":
        result["kind"] = "range"
        minimum = el.find("min")
        maximum = el.find("max")
        result["min"] = _literal(minimum.text) if minimum is not None else None
        result["max"] = _literal(maximum.text) if maximum is not None else None

    elif filter_class == "categorical":
        root = el.find("groupfilter")
        function = root.get("function") if root is not None else None
        if function == "end":
            top = _top_spec(
                root, ref.get("ds") or "", ctx, instances, report, where,
            )
            if top is None:
                _red(
                    report, name, "topn_expression",
                    "Top N requires a literal or parameter count and a simple AGG([Field]) order",
                )
                return None
            result["kind"] = "top"
            result["top"] = top
        elif function == "filter":
            result["kind"] = "condition"
            result["condition"] = root.get("expression") or ""
        elif function in _CATEGORICAL_FUNCTIONS:
            values, exclude = _categorical_values(root)
            result["kind"] = "categorical"
            result["values"] = values
            result["exclude"] = exclude
        else:
            _red(
                report, name, "filter_unsupported",
                "Unsupported categorical groupfilter: {}".format(function or "missing"),
            )
            return None

    else:
        _red(
            report, name, "filter_unsupported",
            "Unsupported filter class: {}".format(filter_class or "missing"),
        )
        return None

    result["show"] = False
    local_tag = str(el.tag).rsplit("}", 1)[-1]
    if local_tag == "datasource-filter" or (el.get("extract") or "").lower() == "true":
        result["level"] = "datasource"
    report.ensure("filter", name)
    return result


def measure_names_pills(
    el: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> List[Dict[str, Any]]:
    """Return the pills referenced by a Measure Names member filter, in order."""
    filter_refs = parse_shelf(el.get("column") or "")
    default_ds = ""
    if filter_refs:
        default_ds = filter_refs[0].get("ds") or ""

    pills: List[Dict[str, Any]] = []
    for node in el.iter("groupfilter"):
        if node.get("function") != "member" or node.get("member") is None:
            continue
        raw_member = node.get("member")
        member = _literal(raw_member)
        refs = parse_shelf(member) if isinstance(member, str) else []
        if not refs:
            report.add(
                "worksheet", where, "red", code="unknown_derivation",
                message="Cannot resolve Measure Names member {!r}".format(raw_member),
            )
            continue
        for ref in refs:
            if not ref.get("ds"):
                ref["ds"] = default_ds
            pill = make_pill(ref, ctx, instances, report, where)
            if pill is not None:
                pills.append(pill)
    return pills
