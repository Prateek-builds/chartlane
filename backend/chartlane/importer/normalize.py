# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Normalise Tableau feature-flag prefixed element and attribute names."""

import re
from typing import List, Optional, Set, Tuple

from lxml import etree


_FCP_NAME = re.compile(r"^_\.fcp\.[A-Za-z0-9]+\.(true|false)\.\.\.(.+)$")


def _fcp_variant(name: object) -> Optional[Tuple[str, str]]:
    """Return (flag value, base name) for a feature-prefixed name."""
    if not isinstance(name, str):
        return None
    match = _FCP_NAME.match(name)
    if match is None:
        return None
    return match.group(1), match.group(2)


def _normalise_attributes(element: etree._Element) -> None:
    variants: List[Tuple[str, str, str, str]] = []
    for name, value in list(element.attrib.items()):
        variant = _fcp_variant(name)
        if variant is not None:
            flag, base = variant
            variants.append((name, flag, base, value))

    # Remove the variants first so false values also respect plain attributes
    # that appeared later in the source. True values always win over false ones.
    for name, _flag, _base, _value in variants:
        del element.attrib[name]
    for _name, flag, base, value in variants:
        if flag == "true" or base not in element.attrib:
            element.set(base, value)


def _normalise_element(
    element: etree._Element, true_sibling_bases: Set[str]
) -> None:
    variant = _fcp_variant(element.tag)
    if variant is not None:
        flag, base = variant
        if flag == "false" and base in true_sibling_bases:
            element.tag = base + "-legacy"
        else:
            element.tag = base

    _normalise_attributes(element)

    # Comments and processing instructions have non-string tags and are left
    # completely untouched. Determine legacy names before renaming any sibling,
    # making the result independent of document order.
    children = [child for child in element if isinstance(child.tag, str)]
    true_bases: Set[str] = set()
    for child in children:
        child_variant = _fcp_variant(child.tag)
        if child_variant is not None and child_variant[0] == "true":
            true_bases.add(child_variant[1])

    for child in children:
        _normalise_element(child, true_bases)


def normalize_fcp(root: etree._Element) -> etree._Element:
    """Normalise feature-prefixed names throughout *root*, in place."""
    _normalise_element(root, set())
    return root
