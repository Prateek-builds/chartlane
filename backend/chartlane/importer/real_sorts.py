# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Import the sort elements emitted by real Tableau workbooks."""

from typing import Any, Dict, Iterator, List, Optional

from .pills import make_pill
from .shelves import parse_shelf


def _tag(el: Any) -> str:
    return str(el.tag).rsplit("}", 1)[-1]


def _walk(el: Any) -> Iterator[Any]:
    """Walk in document order, excluding complete default-sorts subtrees."""
    if _tag(el) == "default-sorts":
        return
    yield el
    for child in el:
        yield from _walk(child)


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
    ref = dict(refs[0])
    if not ref.get("ds"):
        ref["ds"] = next(iter(instances), "")
    return make_pill(ref, ctx, instances, report, where)


def _manual_order(sort_el: Any) -> List[str]:
    order: List[str] = []
    for dictionary in sort_el:
        if _tag(dictionary) != "dictionary":
            continue
        for bucket in dictionary.iter():
            if _tag(bucket) != "bucket" or bucket.text is None:
                continue
            value = bucket.text.strip()
            if len(value) >= 2 and value[0] == value[-1] == '"':
                value = value[1:-1]
            if value == "%all%":
                continue
            order.append(value)
    return order


def parse_real_sorts(
    table_el: Any,
    ctx: Dict[str, Any],
    instances: Dict[str, Dict[str, Dict[str, Any]]],
    report: Any,
    where: str,
) -> List[Dict[str, Any]]:
    """Convert computed, shelf-v2 and manual sorts below a worksheet table."""
    result: List[Dict[str, Any]] = []
    if table_el is None:
        return result

    seen = set()
    for el in _walk(table_el):
        tag = _tag(el)
        if tag == "computed-sort":
            column = el.get("column")
            using_expression = el.get("using")
        elif tag == "shelf-sort-v2":
            column = el.get("dimension-to-sort")
            using_expression = el.get("measure-to-sort-by")
        elif tag == "manual-sort":
            column = el.get("column")
            using_expression = None
        else:
            continue

        target = _first_pill(column, ctx, instances, report, where)
        if target is None:
            continue
        field = target["field"]
        if field in seen:
            continue

        direction = (el.get("direction") or "asc").lower()
        if tag == "manual-sort":
            entry = {
                "field": field,
                "by": "manual",
                "direction": direction,
                "order": _manual_order(el),
            }
        else:
            using = _first_pill(
                using_expression, ctx, instances, report, where,
            )
            if using is None:
                continue
            entry = {
                "field": field,
                "by": "field",
                "pill": using,
                "direction": direction,
            }

        result.append(entry)
        seen.add(field)
    return result


def default_sorts_note(ds_el: Any, report: Any, ds_caption: str) -> None:
    """Report datasource-level default sorts, which have no ChartLane equivalent."""
    if ds_el is None:
        return
    for child in ds_el:
        if _tag(child) == "default-sorts":
            report.add(
                "datasource",
                ds_caption,
                "amber",
                "default_sort_not_mapped",
                "default sort orders of fields are not imported; sort in the sheet instead",
            )
            return
