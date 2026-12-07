# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Export ChartLane filters as the Tableau filter elements understood by the importer.

Column-instance declarations are deliberately not returned here.  The worksheet
exporter collects them through :func:`pills.pill_instance` for filter fields,
top-N ordering fields, and measure pills.
"""

import math
import re
from typing import Any, Dict, Optional, Tuple

from lxml import etree


Element = etree._Element

_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}$")
_TOP_AGGREGATIONS = {
    "SUM": "SUM",
    "AVG": "AVG",
    "MIN": "MIN",
    "MAX": "MAX",
    "COUNT": "COUNT",
    "COUNTD": "COUNTD",
    "MEDIAN": "MEDIAN",
    "ATTR": "ATTR",
    "STDEV": "STDEV",
    "STDEVP": "STDEVP",
    "VAR": "VAR",
    "VARP": "VARP",
}
_SUPPORTED_KINDS = {"categorical", "range", "relative_date", "top", "condition"}


def _pill_ref(ctx: Any, ds_id: str, pill: Any) -> Any:
    """Resolve a pill lazily, keeping pill and filter exports free of import cycles."""
    from .pills import pill_ref

    return pill_ref(ctx, ds_id, pill)


def _filter_name(flt: Dict[str, Any]) -> str:
    pill = flt.get("field")
    if isinstance(pill, dict):
        return str(pill.get("field") or "unknown")
    return "unknown"


def _unsupported(ctx: Any, flt: Dict[str, Any], message: str) -> None:
    ctx.note("filter", _filter_name(flt), "red", "not_exported", message)


def _base_element(ctx: Any, ds_id: str, flt: Dict[str, Any], filter_class: str) -> Element:
    column = _pill_ref(ctx, ds_id, flt.get("field"))
    if not isinstance(column, str) or not column:
        raise ValueError("the filter column has no Tableau shelf reference")

    # Keeping the tag as <filter> works both in worksheets and datasource
    # extras.  The extract attribute is the importer's other datasource-level
    # marker and preserves flt["level"] without requiring a different caller.
    el = etree.Element("filter")
    el.set("class", filter_class)
    el.set("column", column)
    if flt.get("context"):
        el.set("context", "true")
    if flt.get("level") == "datasource":
        el.set("extract", "true")
    return el


def _quoted_string(value: str) -> str:
    # Tableau escapes a double quote inside a quoted literal by doubling it.
    return '"{}"'.format(value.replace('"', '""'))


def _literal(value: Any, range_bound: bool = False) -> str:
    """Return a literal which importer.filters._literal reads back as value."""
    if isinstance(value, str):
        if range_bound and _DATE_RE.fullmatch(value):
            return "#{}#".format(value)
        return _quoted_string(value)
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("non-finite numeric literals cannot be imported")
        return repr(value)
    raise ValueError("unsupported filter literal type: {}".format(type(value).__name__))


def _categorical_children(el: Element, flt: Dict[str, Any]) -> None:
    values = flt.get("values")
    if values is None:
        values = []
    if not isinstance(values, (list, tuple)):
        raise ValueError("categorical values must be a list")

    exclude = bool(flt.get("exclude"))
    root = etree.SubElement(el, "groupfilter")
    root.set("function", "except" if exclude else "union")

    if exclude:
        # All members at the level, except the explicitly listed members.  In
        # particular this also represents the imported All/level-members form
        # when values is empty.
        all_members = etree.SubElement(root, "groupfilter")
        all_members.set("function", "level-members")

    for value in values:
        member = etree.SubElement(root, "groupfilter")
        member.set("function", "member")
        member.set("member", _literal(value))


def _range_children(el: Element, flt: Dict[str, Any]) -> None:
    for tag in ("min", "max"):
        value = flt.get(tag)
        if value is None:
            continue
        bound = etree.SubElement(el, tag)
        bound.text = _literal(value, range_bound=True)


def _relative_periods(relative: Dict[str, Any]) -> Tuple[int, int]:
    last = relative.get("last", 0)
    following = relative.get("next", 0)
    if type(last) is not int or type(following) is not int:
        raise ValueError("relative-date last and next counts must be integers")
    if last < 0 or following < 0:
        raise ValueError("relative-date period counts cannot be negative")

    include_current = bool(relative.get("includeCurrent"))
    if include_current:
        # Including period zero means that at least the current period is in
        # the past/current count.  first..last is then (1-last)..next.
        if last < 1:
            raise ValueError("includeCurrent requires a last count of at least one")
        return 1 - last, following

    if last and following:
        raise ValueError("a window excluding the current period cannot be both past and future")
    if following:
        return 1, following

    # A past-only window ends at -1.  For the empty 0/0 window, 0..-1 also
    # reproduces includeCurrent=False without inventing a period.
    return -last, -1


def _relative_attributes(el: Element, flt: Dict[str, Any]) -> None:
    relative = flt.get("relative")
    if not isinstance(relative, dict):
        raise ValueError("relative_date filter has no relative specification")

    first, last_period = _relative_periods(relative)
    unit = str(relative.get("unit") or "day").lower()
    anchor = str(relative.get("anchor") or "today")
    el.set("period-type", unit)
    el.set("first-period", str(first))
    el.set("last-period", str(last_period))
    el.set("anchor", anchor)


def _top_count(ctx: Any, top: Dict[str, Any]) -> str:
    parameter = top.get("nParam")
    if parameter is not None:
        if not isinstance(parameter, str) or parameter not in ctx.param_internal:
            raise ValueError("top-N count refers to an unknown parameter")
        internal = ctx.param_internal[parameter]
        return "[Parameters].[{}]".format(internal)

    count = top.get("n")
    if type(count) is not int:
        raise ValueError("top-N count must be an integer or a parameter reference")
    return str(count)


def _top_children(ctx: Any, ds_id: str, el: Element, flt: Dict[str, Any]) -> None:
    top = flt.get("top")
    if not isinstance(top, dict):
        raise ValueError("top filter has no top specification")

    direction = str(top.get("direction") or "top").lower()
    if direction not in ("top", "bottom"):
        raise ValueError("top-N direction must be top or bottom")

    by = top.get("by")
    if not isinstance(by, dict):
        raise ValueError("top-N filter has no ordering pill")
    aggregation = _TOP_AGGREGATIONS.get(str(by.get("agg") or "").upper())
    if aggregation is None:
        raise ValueError("top-N ordering aggregation is not readable by the importer")

    field = by.get("field")
    if not isinstance(field, str) or not field:
        raise ValueError("top-N ordering pill has no field")
    internal_field = ctx.calc_internal.get((ds_id, field), field)
    if "]" in internal_field:
        raise ValueError("top-N ordering field contains an unsupported closing bracket")

    root = etree.SubElement(el, "groupfilter")
    root.set("function", "end")
    root.set("count", _top_count(ctx, top))
    root.set("end", direction)

    order = etree.SubElement(root, "groupfilter")
    order.set("function", "order")
    order.set("expression", "{}([{}])".format(aggregation, internal_field))
    order.set("direction", "descending" if direction == "top" else "ascending")


def _condition_children(ctx: Any, ds_id: str, el: Element, flt: Dict[str, Any]) -> None:
    condition = flt.get("condition")
    if not isinstance(condition, str):
        raise ValueError("condition filter has no formula")
    root = etree.SubElement(el, "groupfilter")
    root.set("function", "filter")
    root.set("expression", ctx.internal_formula(ds_id, condition))


def filter_element(ctx: Any, ds_id: str, flt: Dict[str, Any]) -> Optional[Element]:
    """Return the XML for one ChartLane filter, or ``None`` when it cannot round trip."""
    if not isinstance(flt, dict):
        ctx.note("filter", "unknown", "red", "not_exported", "Filter specification is not a mapping")
        return None

    kind = flt.get("kind")
    if kind not in _SUPPORTED_KINDS:
        if kind == "wildcard":
            message = "Wildcard filters are not read by the ChartLane importer"
        else:
            message = "Unsupported ChartLane filter kind: {}".format(kind or "missing")
        _unsupported(ctx, flt, message)
        return None

    try:
        if kind == "relative_date":
            el = _base_element(ctx, ds_id, flt, "relative-date")
            _relative_attributes(el, flt)
        elif kind == "range":
            el = _base_element(ctx, ds_id, flt, "quantitative")
            _range_children(el, flt)
        else:
            el = _base_element(ctx, ds_id, flt, "categorical")
            if kind == "categorical":
                _categorical_children(el, flt)
            elif kind == "top":
                _top_children(ctx, ds_id, el, flt)
            else:
                _condition_children(ctx, ds_id, el, flt)
        return el
    except (KeyError, TypeError, ValueError) as exc:
        _unsupported(ctx, flt, "Cannot export {} filter: {}".format(kind, exc))
        return None


def measure_names_filter(ctx: Any, ds_id: str, measure_pills: Any) -> Element:
    """Build the categorical ``[:Measure Names]`` filter for measureValues.

    Each member is a quoted shelf reference, for example
    ``\"[federated.0123456789].[sum:Sales:qk]\"``.  Member order is significant
    because the importer uses it as the order of the sheet's measure pills.
    """
    internal_ds = ctx.ds_internal[ds_id]
    el = etree.Element("filter")
    el.set("class", "categorical")
    el.set("column", "[{}].[:Measure Names]".format(internal_ds))

    root = etree.SubElement(el, "groupfilter")
    root.set("function", "union")
    for pill in measure_pills or []:
        reference = _pill_ref(ctx, ds_id, pill)
        if not isinstance(reference, str) or not reference:
            raise ValueError("Measure Names pill has no Tableau shelf reference")
        member = etree.SubElement(root, "groupfilter")
        member.set("function", "member")
        member.set("member", _quoted_string(reference))
    return el
