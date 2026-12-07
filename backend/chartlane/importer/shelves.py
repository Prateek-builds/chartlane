# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Parsing helpers for Tableau shelf expressions and column instances."""

import re
from typing import Dict, List, Optional


_REF_RE = re.compile(r"\[([^\]]*)\](?:\s*\.\s*\[([^\]]*)\])?")

_TYPES = {
    "nk": "nominal",
    "ok": "ordinal",
    "qk": "quantitative",
}

_DERIVATIONS = {
    "none": "None",
    "sum": "Sum",
    "avg": "Avg",
    "min": "Min",
    "max": "Max",
    "cnt": "Count",
    "ctd": "CountD",
    "med": "Median",
    "attr": "Attribute",
    "usr": "User",
    "std": "Stdev",
    "stp": "Stdevp",
    "var": "Var",
    "vrp": "Varp",
    "io": "InOut",
    "yr": "Year",
    "qr": "Quarter",
    "mn": "Month",
    "dy": "Day",
    "wk": "Week",
    "wd": "Weekday",
    "hr": "Hour",
    "mi": "Minute",
    "sc": "Second",
    "tyr": "Year-Trunc",
    "tqr": "Quarter-Trunc",
    "tmn": "Month-Trunc",
    "twk": "Week-Trunc",
    "tdy": "Day-Trunc",
    "thr": "Hour-Trunc",
    "tmi": "Minute-Trunc",
}

_QUICK_CALCS = {
    "pcto": "PctTotal",
    "cum": "CumTotal",
    "diff": "Diff",
    "pcdf": "PctDiff",
    "rank": "Rank",
    "pctl": "Percentile",
    "mavg": "MovingCalc",
    "idx": "Index",
}


def parse_shelf(expr: str) -> List[Dict[str, Optional[str]]]:
    """Return bracketed datasource/column references in shelf order."""
    refs: List[Dict[str, Optional[str]]] = []
    if not expr:
        return refs

    for match in _REF_RE.finditer(expr):
        first, second = match.groups()
        if second is None:
            ds = None
            instance = first
        else:
            ds = first
            instance = second
        if instance == "Multiple Values":
            instance = ":Measure Values"
        refs.append({"ds": ds, "instance": instance})
    return refs


def decode_instance(name: str) -> Optional[Dict[str, str]]:
    """Decode ``[quick:]derivation:column:typecode``, or return ``None``."""
    if not name:
        return None

    parts = name.split(":")
    if len(parts) < 3:
        return None

    instance_type = _TYPES.get(parts[-1])
    if instance_type is None:
        return None

    quick = _QUICK_CALCS.get(parts[0])
    prefix_index = 1 if quick is not None else 0
    if len(parts) < prefix_index + 3:
        return None

    derivation = _DERIVATIONS.get(parts[prefix_index])
    if derivation is None:
        return None

    column = ":".join(parts[prefix_index + 1:-1])
    if not column:
        return None

    decoded = {
        "derivation": derivation,
        "column": column,
        "type": instance_type,
    }
    if quick is not None:
        decoded["quick"] = quick
    return decoded
