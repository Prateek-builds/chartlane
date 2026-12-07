# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Datasource-level date options and filters (Sheet Spec v0.2)."""

from typing import Any, Dict, Optional

from .filters import parse_filter


_MONTHS = {
    "january": 1, "jan": 1,
    "february": 2, "feb": 2,
    "march": 3, "mar": 3,
    "april": 4, "apr": 4,
    "may": 5,
    "june": 6, "jun": 6,
    "july": 7, "jul": 7,
    "august": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10,
    "november": 11, "nov": 11,
    "december": 12, "dec": 12,
}


def _month_number(raw: str) -> Optional[int]:
    text = raw.strip().lower()
    if text in _MONTHS:
        return _MONTHS[text]
    try:
        number = int(text)
    except ValueError:
        return None
    return number if 1 <= number <= 12 else None


def parse_datasource_extras(
    ds_el: Any,
    ctx: Dict[str, Any],
    report: Any,
    ds_caption: str,
) -> Dict[str, Any]:
    """Return the datasource's supported date options and direct filters."""
    result: Dict[str, Any] = {}

    options = ds_el.find("date-options")
    if options is not None:
        start_of_week = options.get("start-of-week")
        if start_of_week:
            result["startOfWeek"] = start_of_week.strip().lower()

        fiscal_start = options.get("fiscal-year-start")
        if fiscal_start is not None:
            month = _month_number(fiscal_start)
            if month is None:
                report.add(
                    "datasource", ds_caption, "amber",
                    code="date_options_unmapped",
                    message=(
                        "Fiscal year start {!r} is not a month name or a number "
                        "from 1 to 12; the option was not imported"
                    ).format(fiscal_start),
                )
            else:
                result["fiscalYearStart"] = month

    filters = []
    for element in ds_el.findall("filter"):
        parsed = parse_filter(element, ctx, {}, report, ds_caption)
        if parsed is not None:
            parsed["show"] = False
            filters.append(parsed)
    if filters:
        result["filters"] = filters

    return result
