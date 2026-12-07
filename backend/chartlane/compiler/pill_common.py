# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared pill metadata types and small helpers."""

from dataclasses import dataclass
from typing import Any, Dict, Optional

from sqlglot import exp


_NUMERIC_TYPES = {"integer", "real"}
_DATE_TYPES = {"date", "datetime"}
_OUTPUT_TYPES = {"string", "integer", "real", "date", "datetime", "boolean"}
_AGGREGATES = {"SUM", "AVG", "MIN", "MAX", "COUNT", "COUNTD", "MEDIAN", "ATTR", "STDEV", "STDEVP", "VAR", "VARP"}
_DATE_PARTS = {
    "iso-year",
    "iso-quarter",
    "iso-week",
    "iso-weekday",
    "monthyear",
    "year",
    "quarter",
    "month",
    "day",
    "week",
    "weekday",
    "hour",
    "minute",
    "second",
    "dayofyear",
}
_TRUNC_PARTS = {"year", "quarter", "month", "week", "day", "hour", "minute", "second"}
_TIME_PARTS = {"hour", "minute", "second"}


@dataclass
class PillInfo:
    """A resolved pill and its SQL at the base-row/aggregation level."""

    pill: Dict[str, Any]
    shelf: str
    name: str
    field: str
    type: str
    role: str
    discrete: bool
    agg: str
    kind: str
    sql: Optional[exp.Expression]
    formula: Optional[str] = None
    date_part: Optional[str] = None


def _lookup_key(mapping: Dict[str, Any], name: str) -> Optional[str]:
    if name in mapping:
        return name
    folded = name.casefold()
    for key in mapping:
        if key.casefold() == folded:
            return key
    return None


def _field_ref(field: str) -> str:
    return "[" + field.replace("]", "]]") + "]"


def _display_name(alias: Any, fallback: str) -> str:
    return str(alias) if alias is not None else fallback


def _known_type(value: str, default: str) -> str:
    return value if value in _OUTPUT_TYPES else default
