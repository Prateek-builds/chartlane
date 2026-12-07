# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import Tableau computed sets (top/bottom N and condition sets)."""

import re
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Mapping, Optional, Tuple

from .formula import rename_refs


_CALC_CLASSES = {"tableau", "categorical-bin", "bin"}
_USER_UI_BUILDER = "{http://www.tableausoftware.com/xml/user}ui-builder"
_AGG_EXPRESSION = re.compile(
    r"^\s*([A-Za-z][A-Za-z0-9_]*)\s*\(\s*(\[.*\])\s*\)\s*$"
)


def _local_name(name: Optional[str]) -> str:
    if not name:
        return ""
    name = name.strip()
    if len(name) >= 2 and name.startswith("[") and name.endswith("]"):
        return name[1:-1].replace("]]", "]")
    return name


def _bracket_parts(reference: Optional[str]) -> List[str]:
    text = (reference or "").strip()
    parts: List[str] = []
    pos = 0
    while pos < len(text):
        if text[pos] == ".":
            pos += 1
            continue
        if text[pos] != "[":
            return []
        pos += 1
        chars: List[str] = []
        closed = False
        while pos < len(text):
            if text[pos] == "]":
                if pos + 1 < len(text) and text[pos + 1] == "]":
                    chars.append("]")
                    pos += 2
                    continue
                pos += 1
                closed = True
                break
            chars.append(text[pos])
            pos += 1
        if not closed:
            return []
        parts.append("".join(chars))
        if pos < len(text) and text[pos] != ".":
            return []
    return parts


def _reference_name(reference: Optional[str]) -> str:
    parts = _bracket_parts(reference)
    return parts[-1] if parts else _local_name(reference)


def _element_children(element: Any) -> List[Any]:
    return [child for child in element if isinstance(child.tag, str)]


def _single_groupfilter(element: Any) -> Optional[Any]:
    children = _element_children(element)
    if len(children) != 1 or children[0].tag != "groupfilter":
        return None
    return children[0]


def _level(element: Optional[Any]) -> Optional[str]:
    if (
        element is None
        or element.get("function") != "level-members"
        or _element_children(element)
    ):
        return None
    return element.get("level") or None


def _parameter_caption(reference: str, params: Mapping[str, str]) -> Optional[str]:
    parts = _bracket_parts(reference)
    if len(parts) >= 2 and parts[-2] == "Parameters":
        return params.get(parts[-1], parts[-1])
    if len(parts) == 1:
        return params.get(parts[0], parts[0])
    return None


def _count(text: Optional[str], params: Mapping[str, str]) -> Optional[Dict[str, Any]]:
    value = (text or "").strip()
    caption = _parameter_caption(value, params)
    if caption is not None:
        return {"nParam": caption}
    try:
        number = Decimal(value)
    except (InvalidOperation, ValueError):
        return None
    if not number.is_finite() or number != number.to_integral_value():
        return None
    return {"n": int(number)}


def _aggregate(expression: Optional[str]) -> Optional[Tuple[str, str]]:
    match = _AGG_EXPRESSION.match(expression or "")
    if match is None:
        return None
    parts = _bracket_parts(match.group(2))
    if len(parts) != 1 or not parts[0]:
        return None
    return match.group(1).upper(), parts[0]


def _datasource(group_el: Any) -> Optional[Any]:
    getparent = getattr(group_el, "getparent", None)
    return getparent() if callable(getparent) else None


def _field_names(ds_el: Optional[Any], ctx: Mapping[str, Any]) -> Mapping[str, str]:
    names = ctx.get("field_names") or {}
    if not isinstance(names, Mapping):
        return {}
    if ds_el is not None:
        for internal in (ds_el.get("name"), ds_el.get("formatted-name")):
            nested = names.get(internal) if internal else None
            if isinstance(nested, Mapping):
                return nested
    if names and all(isinstance(value, Mapping) for value in names.values()):
        if len(names) == 1:
            return next(iter(names.values()))
        return {}
    return names


def _derived_calc_mapping(
    ds_el: Optional[Any], field_names: Mapping[str, str]
) -> Dict[str, str]:
    mapping: Dict[str, str] = {}
    if ds_el is None:
        return mapping
    for column in ds_el.findall("column"):
        if column.get("param-domain-type") is not None:
            continue
        if not any(
            calculation.get("class") in _CALC_CLASSES
            for calculation in column.findall("calculation")
        ):
            continue
        local = _local_name(column.get("name"))
        if local:
            mapping[local] = field_names.get(local, column.get("caption") or local)
    for group in ds_el.findall("group"):
        if (
            group.get(_USER_UI_BUILDER) == "filter-group"
            or group.get("user:ui-builder") == "filter-group"
        ):
            local = _local_name(group.get("name"))
            if local:
                mapping[local] = field_names.get(local, group.get("caption") or local)
    return mapping


def _calc_mapping(
    ds_el: Optional[Any],
    ctx: Mapping[str, Any],
    field_names: Mapping[str, str],
) -> Mapping[str, str]:
    for key in ("calc_mapping", "calc_map", "mapping"):
        supplied = ctx.get(key)
        if isinstance(supplied, Mapping):
            return supplied
    return _derived_calc_mapping(ds_el, field_names)


def parse_computed_set(group_el: Any, ctx: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Parse a computed set, returning None for unsupported XML shapes."""
    name = group_el.get("caption") or _local_name(group_el.get("name"))
    roots = _element_children(group_el)
    if not name or len(roots) != 1 or roots[0].tag != "groupfilter":
        return None

    root = roots[0]
    ds_el = _datasource(group_el)
    field_names = _field_names(ds_el, ctx)
    params = ctx.get("params") or {}
    calc_mapping = _calc_mapping(ds_el, ctx, field_names)
    function = root.get("function")

    if function == "filter":
        level = _level(_single_groupfilter(root))
        expression = root.get("expression")
        if level is None or expression is None or not expression.strip():
            return None
        local_level = _reference_name(level)
        return {
            "name": name,
            "field": field_names.get(local_level, local_level),
            "exclude": False,
            "condition": rename_refs(expression, calc_mapping, params),
        }

    if function != "end":
        return None
    end = (root.get("end") or "").strip().lower()
    if end not in ("top", "bottom"):
        return None

    order = _single_groupfilter(root)
    if order is None or order.get("function") != "order":
        return None
    level = _level(_single_groupfilter(order))
    aggregate = _aggregate(order.get("expression"))
    count = _count(root.get("count"), params)
    if level is None or aggregate is None or count is None:
        return None

    agg, local_field = aggregate
    local_level = _reference_name(level)
    top: Dict[str, Any] = dict(count)
    top["by"] = {
        "field": field_names.get(local_field, local_field),
        "agg": agg,
    }
    top["direction"] = "top" if end == "top" else "bottom"
    return {
        "name": name,
        "field": field_names.get(local_level, local_level),
        "exclude": False,
        "top": top,
    }
