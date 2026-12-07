# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Quick-filter metadata and distinct values for published workbook views."""
import copy
import datetime as dt
import json
from decimal import Decimal
from typing import Any, Dict, List, Optional, Set

from sqlalchemy.orm import Session

from chartlane.jobs import query_exec

from .content_read import get_content
from .errors import BadInput, NotFound


DEFAULT_VALUE_LIMIT = 200
MAX_VALUE_LIMIT = 1000


def _named_view(views: Any, name: str) -> Optional[Dict[str, Any]]:
    """Find a sheet or dashboard in either supported content representation."""
    if isinstance(views, dict):
        candidate = views.get(name)
        return candidate if isinstance(candidate, dict) else None
    if isinstance(views, list):
        for candidate in views:
            if isinstance(candidate, dict) and candidate.get("name") == name:
                return candidate
    return None


def _has_view(views: Any, name: str) -> bool:
    if isinstance(views, dict):
        return name in views
    if isinstance(views, list):
        return any(
            candidate == name
            or (
                isinstance(candidate, dict)
                and candidate.get("name") == name
            )
            for candidate in views
        )
    return False


def _sheet_for_view(
    content: Dict[str, Any],
    view: str,
) -> Optional[Dict[str, Any]]:
    """Return a sheet, return None for a dashboard, or reject an unknown view."""
    sheets = content.get("sheets")
    if _has_view(sheets, view):
        sheet = _named_view(sheets, view)
        if sheet is None:
            raise NotFound("view not found")
        return sheet

    if _has_view(content.get("dashboards"), view):
        return None
    raise NotFound("view not found")


def _field_name(pill: Any) -> Optional[str]:
    """Extract a field name from a pill or a filter's nested field pill."""
    if isinstance(pill, str):
        return pill or None
    if not isinstance(pill, dict):
        return None

    field = pill.get("field")
    if isinstance(field, str):
        return field or None
    if isinstance(field, dict):
        return _field_name(field)
    return None


def _categorical_fields(
    sheet: Dict[str, Any],
    shown_only: bool,
) -> List[str]:
    fields: List[str] = []
    filters = sheet.get("filters")
    if not isinstance(filters, list):
        return fields

    for filter_spec in filters:
        if not isinstance(filter_spec, dict):
            continue
        if filter_spec.get("kind") != "categorical":
            continue
        if shown_only and filter_spec.get("show") is not True:
            continue
        field = _field_name(filter_spec.get("field"))
        if field is not None:
            fields.append(field)
    return fields


def _is_dimension_pill(pill: Any) -> bool:
    if isinstance(pill, str):
        return bool(pill)
    if not isinstance(pill, dict) or _field_name(pill) is None:
        return False
    agg = pill.get("agg", "NONE")
    return agg is None or str(agg).upper() == "NONE"


def _mark_pills(node: Any):
    """Yield pills nested in mark encodings, ignoring ordinary mark settings."""
    if isinstance(node, dict):
        if "field" in node:
            yield node
        else:
            for value in node.values():
                yield from _mark_pills(value)
    elif isinstance(node, list):
        for value in node:
            yield from _mark_pills(value)


def _dimension_fields(sheet: Dict[str, Any]) -> Set[str]:
    """Collect dimensions placed on row, column, or mark-encoding shelves."""
    fields: Set[str] = set()

    for shelf_name in ("columns", "rows"):
        shelf = sheet.get(shelf_name)
        if not isinstance(shelf, list):
            continue
        for pill in shelf:
            if _is_dimension_pill(pill):
                field = _field_name(pill)
                if field is not None:
                    fields.add(field)

    marks = sheet.get("marks")
    if isinstance(marks, dict):
        for key, encoding in marks.items():
            if key == "type":
                continue
            for pill in _mark_pills(encoding):
                if _is_dimension_pill(pill):
                    field = _field_name(pill)
                    if field is not None:
                        fields.add(field)

    return fields


def _derived_content(
    content: Dict[str, Any],
    view: str,
    sheet: Dict[str, Any],
    field: str,
) -> Dict[str, Any]:
    """Build the single-sheet, unfiltered query used to enumerate values."""
    derived_sheet = copy.deepcopy(sheet)
    derived_sheet["columns"] = [
        {
            "field": field,
            "agg": "NONE",
            "discrete": True,
            "date": None,
            "tableCalc": None,
            "alias": None,
        }
    ]
    derived_sheet["rows"] = []
    derived_sheet["filters"] = []
    derived_sheet["marks"] = {}

    derived_content = dict(content)
    derived_content["sheets"] = {view: derived_sheet}
    return derived_content


def _result_rows(result: Dict[str, Any]) -> List[Any]:
    rows = result.get("rows")
    if rows is None:
        data = result.get("data")
        if isinstance(data, dict):
            rows = data.get("rows")
        else:
            rows = data
    if isinstance(rows, (list, tuple)):
        return list(rows)
    return []


def _row_value(row: Any, field: str) -> Any:
    """Extract the derived query's sole value from common row representations."""
    if isinstance(row, dict):
        if field in row:
            return row[field]
        if "values" in row:
            values = row["values"]
            if isinstance(values, dict):
                if field in values:
                    return values[field]
                return next(iter(values.values()), None)
            if isinstance(values, (list, tuple)):
                return values[0] if values else None
            return values
        if "value" in row and len(row) == 1:
            return row["value"]
        return next(iter(row.values()), None)
    if isinstance(row, (list, tuple)):
        return row[0] if row else None
    return row


def _json_scalar(value: Any) -> Any:
    """Convert database scalar types to values directly representable in JSON."""
    if value is None or isinstance(value, (str, bool, int, float)):
        return value
    if isinstance(value, Decimal):
        if value.is_finite() and value == value.to_integral_value():
            return int(value)
        return float(value)
    if isinstance(value, (dt.datetime, dt.date, dt.time)):
        return value.isoformat()
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return str(value)


def _sort_key(value: Any) -> Any:
    # A single database column normally has one type. The type rank also gives
    # deterministic ordering to databases that return mixed JSON scalar types.
    if isinstance(value, bool):
        return (0, int(value))
    if isinstance(value, (int, float)):
        return (1, value)
    if isinstance(value, str):
        return (2, value)
    return (3, str(value))


def filter_fields(
    db: Session,
    cur: Any,
    workbook_id: int,
    view: str,
) -> List[Dict[str, str]]:
    """List shown categorical quick filters on a readable sheet."""
    content = get_content(db, cur, "workbook", workbook_id)
    sheet = _sheet_for_view(content, view)
    if sheet is None:
        return []

    return [
        {"field": field, "kind": "categorical"}
        for field in _categorical_fields(sheet, shown_only=True)
    ]


def filter_values(
    db: Session,
    cur: Any,
    workbook_id: int,
    view: str,
    field: str,
    limit: int = DEFAULT_VALUE_LIMIT,
) -> Dict[str, Any]:
    """Return sorted, distinct, non-null values for an allowed sheet field."""
    if not isinstance(field, str) or not field:
        raise BadInput("field is required")
    if (
        isinstance(limit, bool)
        or not isinstance(limit, int)
        or not 1 <= limit <= MAX_VALUE_LIMIT
    ):
        raise BadInput("limit must be between 1 and 1000")

    content = get_content(db, cur, "workbook", workbook_id)
    sheet = _sheet_for_view(content, view)
    if sheet is None:
        raise BadInput("filter values are only available for sheets")

    allowed = set(_categorical_fields(sheet, shown_only=False))
    allowed.update(_dimension_fields(sheet))
    if field not in allowed:
        raise BadInput("unknown field")

    derived = _derived_content(content, view, sheet, field)
    result = query_exec.run_sheet_as(
        db,
        cur.user,
        cur.site.id,
        derived,
        view,
    )

    unique: Dict[str, Any] = {}
    for row in _result_rows(result):
        value = _json_scalar(_row_value(row, field))
        if value is None:
            continue
        key = json.dumps(
            value,
            ensure_ascii=False,
            separators=(",", ":"),
        )
        if key not in unique:
            unique[key] = value

    values = sorted(unique.values(), key=_sort_key)
    truncated = len(values) > limit
    return {
        "field": field,
        "values": values[:limit],
        "truncated": truncated,
    }


__all__ = ["filter_fields", "filter_values"]
