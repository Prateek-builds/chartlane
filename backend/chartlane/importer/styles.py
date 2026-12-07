# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Style attributes that are not yet mapped into a ChartLane worksheet."""

from typing import List, Optional, Set

from lxml import etree


_HANDLED_ATTRS = frozenset(
    (
        "text-format",
        "line-visibility",
        "mark-labels-show",
        "mark-labels-cull",
    )
)


def unmapped_style_attrs(table_el: Optional[etree._Element]) -> List[str]:
    """Return unmapped style attributes once each, in document order.

    Only style rules directly below a table or pane style element are
    inspected.  Encodings are distinguished from formats in the returned
    names so that both kinds remain visible in the conversion report.
    """
    if table_el is None:
        return []

    names: List[str] = []
    seen: Set[str] = set()
    rules = table_el.xpath("./style/style-rule | .//pane/style/style-rule")

    for rule in rules:
        element = rule.get("element") or ""
        for child in rule:
            if child.tag not in ("format", "encoding"):
                continue
            attr = child.get("attr")
            if not attr or attr in _HANDLED_ATTRS:
                continue
            if child.tag == "encoding":
                name = "{}:encoding:{}".format(element, attr)
            else:
                name = "{}:{}".format(element, attr)
            if name not in seen:
                seen.add(name)
                names.append(name)

    return names
