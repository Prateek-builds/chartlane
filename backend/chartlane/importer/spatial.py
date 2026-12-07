# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Detection of spatial function calls in Tableau calculation formulas."""

import re
from typing import List


_SPATIAL_NAMES = (
    "MAKEPOINT",
    "MAKELINE",
    "DISTANCE",
    "BUFFER",
    "AREA",
    "INTERSECTS",
    "OVERLAPS",
    "SHAPETYPE",
)
_CALL_RE = re.compile(
    r"(" + "|".join(_SPATIAL_NAMES) + r")(?=\s*\()",
    re.IGNORECASE,
)


def _skip_string(text: str, start: int) -> int:
    """Return the first position after a quoted string."""
    quote = text[start]
    i = start + 1
    size = len(text)

    while i < size:
        if text[i] == "\\":
            i = min(i + 2, size)
        elif text[i] == quote:
            if i + 1 < size and text[i + 1] == quote:
                i += 2
            else:
                return i + 1
        else:
            i += 1

    return size


def spatial_functions(formula: str) -> List[str]:
    """Return sorted, unique spatial function names called by *formula*.

    Strings and comments are skipped. A name only counts when it is followed
    by optional whitespace and ``(``, and is not immediately preceded by a
    letter, digit, underscore, or opening field-reference bracket.
    """
    found = set()
    i = 0
    size = len(formula)

    while i < size:
        char = formula[i]

        if char in ("'", '"'):
            i = _skip_string(formula, i)
            continue

        if char == "/" and i + 1 < size and formula[i + 1] == "/":
            i += 2
            while i < size and formula[i] not in "\r\n":
                i += 1
            continue

        if char == "/" and i + 1 < size and formula[i + 1] == "*":
            close = formula.find("*/", i + 2)
            i = size if close < 0 else close + 2
            continue

        if i:
            previous = formula[i - 1]
            if previous.isalnum() or previous in "_[":
                i += 1
                continue

        match = _CALL_RE.match(formula, i)
        if match is not None:
            found.add(match.group(1).upper())
            i = match.end(1)
        else:
            i += 1

    return sorted(found)
