# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Extract worksheet mark-label settings from Tableau style rules."""

from typing import Dict, Optional

from lxml import etree


_LABEL_ATTRS = {
    "mark-labels-show": "show",
    "mark-labels-cull": "cull",
}


def _bool_value(value: Optional[str]) -> bool:
    return (value or "").strip().lower() in ("true", "1")


def label_options(table_el: Optional[etree._Element]) -> Optional[Dict[str, bool]]:
    """Return label options declared by table or pane mark style rules.

    Options are collected in document order, so a later declaration of the
    same attribute replaces an earlier one.  An absent value is treated as
    false, while an element without either label attribute yields ``None``.
    """
    if table_el is None:
        return None

    options: Dict[str, bool] = {}
    rules = table_el.xpath(
        "./style/style-rule[@element='mark'] | "
        ".//pane/style/style-rule[@element='mark']"
    )
    for rule in rules:
        for fmt in rule.findall("format"):
            key = _LABEL_ATTRS.get(fmt.get("attr") or "")
            if key is not None:
                options[key] = _bool_value(fmt.get("value"))

    return options or None
