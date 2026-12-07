# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Default number-format hints for quick table calculations."""

from typing import Any, Dict, List, Optional


PERCENT = {"number": "percent", "decimals": 1}
WHOLE = {"number": "number", "decimals": 0}

_PERCENT_TYPES = frozenset(
    {
        "percent_of_total",
        "percent_difference",
        "yoy_growth",
        "compound_growth",
    }
)
_WHOLE_TYPES = frozenset({"rank", "index", "size"})
_BASE_TYPES = frozenset({"running_total", "ytd_total", "moving_average"})   # keep the field's own format


def default_format(table_calc: Any) -> Optional[dict]:
    """Return a fresh format hint for a table calculation, if it has one."""
    if not isinstance(table_calc, dict):
        return None

    calc_type = table_calc.get("type")
    if not isinstance(calc_type, str):
        return None

    calc_type = calc_type.lower()
    if calc_type in _PERCENT_TYPES:
        return dict(PERCENT)
    if calc_type in _WHOLE_TYPES:
        return dict(WHOLE)
    return None


def apply_default_formats(
    columns: List[Dict[str, Any]],
    user_formats: Optional[Dict[str, Any]],
) -> None:
    """Attach table-calc format hints unless the user formatted the field."""
    formats = user_formats if user_formats is not None else {}

    for column in columns:
        if "_tc" not in column:
            continue

        table_calc = column.pop("_tc")
        field = column.get("field")
        name = column.get("name")
        explicit = field in formats or name in formats
        calc_type = str((table_calc or {}).get("type") or "").lower() if isinstance(table_calc, dict) else ""
        if calc_type in _BASE_TYPES:
            base = formats.get(field) if field in formats else formats.get(name)
            if isinstance(base, dict) and base:
                column["format"] = dict(base)   # running / window totals show in the base field's format
            continue
        hint = default_format(table_calc)
        if hint is None or explicit:
            continue

        column["format"] = hint
