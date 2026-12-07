# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Parse Tableau number and date format strings into ChartLane FormatSpecs."""

import re
from typing import Dict, Optional, Union


FormatSpec = Dict[str, Union[str, int]]

_DATE_TOKEN = re.compile(r"yy|dd|mmm", re.IGNORECASE)
_DECIMAL_PLACES = re.compile(r"\.([0#]+)")


def parse_format(raw: Optional[str]) -> Optional[FormatSpec]:
    """Return a FormatSpec for *raw*, or ``None`` for an empty format.

    Unrecognised formats are retained in their original form so that no source
    formatting information is lost.
    """
    if not raw:
        return None

    spec: FormatSpec = {"tableau": raw}
    date_text = raw[1:] if raw.startswith("*") else raw
    has_number_pattern = "#" in raw or "0" in raw

    if not has_number_pattern and _DATE_TOKEN.search(date_text):
        spec["number"] = "date"
        spec["date"] = date_text
        return spec

    # A recognised prefix without any numeric placeholders is just unknown
    # text, rather than a usable currency, percent, or number format.
    if not has_number_pattern:
        return spec

    prefix = raw[:1]
    if prefix == "c":
        spec["number"] = "currency"
    elif prefix == "p":
        spec["number"] = "percent"
    else:
        # This covers both the explicit ``n`` prefix and prefix-less numeric
        # formats such as ``#,##0.0``.
        spec["number"] = "number"

    sections = raw.split(";")
    decimal_match = _DECIMAL_PLACES.search(sections[0])
    spec["decimals"] = len(decimal_match.group(1)) if decimal_match else 0

    if any(section.startswith("(") for section in sections[1:]):
        spec["negative"] = "parens"

    return spec
