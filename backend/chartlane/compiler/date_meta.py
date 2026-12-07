# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Per-field Default Properties > Date Properties: a field's own fiscal year start and week start.

`datasources[].fields[<name>]` may carry `fiscalYearStart` (month 1-12) and `weekStart` (a day name, or 0-6 from Sunday). They
override the data source's defaults for the date parts, DATETRUNC and the other date functions of THAT field, on a shelf and in calcs.
"""
from dataclasses import replace
from typing import Any, Optional

_DAYS = ("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")


def _meta(ctx: Any, field: str) -> dict:
    folded = str(field).casefold()
    for name, meta in (getattr(ctx, "field_meta", None) or {}).items():
        if str(name).casefold() == folded and isinstance(meta, dict):
            return meta
    return {}


def _fiscal(value: Any) -> Optional[int]:
    try:
        month = int(value)
    except (TypeError, ValueError):
        return None
    return month if 1 <= month <= 12 else None


def _week(value: Any) -> Optional[str]:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int) or (isinstance(value, str) and value.strip().isdigit()):
        index = int(value)
        return _DAYS[index] if 0 <= index <= 6 else None
    text = str(value).strip().lower()
    for day in _DAYS:
        if text == day or (len(text) >= 3 and day.startswith(text)):
            return day
    return None


def field_date_ctx(ctx: Any, field: Any) -> Any:
    """`ctx` with the field's own fiscal year start / week start applied (the same ctx when it sets neither)."""
    if not isinstance(field, str):
        return ctx
    meta = _meta(ctx, field)
    changes = {}
    fiscal = _fiscal(meta.get("fiscalYearStart"))
    if fiscal is not None:
        changes["fiscal_year_start"] = fiscal
    week = _week(meta.get("weekStart"))
    if week is not None:
        changes["start_of_week"] = week
    return replace(ctx, **changes) if changes else ctx
