# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Planning for data blending: split one sheet into per-datasource sheets."""

from copy import deepcopy
from typing import Any, Dict, List, Tuple


Sheet = Dict[str, Any]
Pill = Dict[str, Any]
Location = Tuple[str, int]

_SINGLE_MARK_SHELVES = ("color", "size", "shape", "angle")
_LIST_MARK_SHELVES = ("label", "detail", "path", "tooltip")


def iter_pills(sheet: Sheet) -> List[Tuple[Location, Pill]]:
    """Return view pills in shelf order, with locations stable enough for joining."""
    result: List[Tuple[Location, Pill]] = []

    for shelf in ("columns", "rows"):
        for index, pill in enumerate(sheet.get(shelf) or []):
            result.append(((shelf, index), pill))

    marks = sheet.get("marks") or {}
    for shelf in _SINGLE_MARK_SHELVES:
        pill = marks.get(shelf)
        if pill is not None:
            result.append(((shelf, 0), pill))

    for shelf in _LIST_MARK_SHELVES:
        for index, pill in enumerate(marks.get(shelf) or []):
            result.append(((shelf, index), pill))

    return result


def _unsupported(feature: str) -> None:
    raise ValueError(f"{feature} is not supported with data blending yet")


def _has_true_flag(value: Any) -> bool:
    if isinstance(value, dict):
        return any(_has_true_flag(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_has_true_flag(item) for item in value)
    return bool(value)


def _validate(sheet: Sheet, pills: List[Tuple[Location, Pill]]) -> None:
    for _, pill in pills:
        if pill.get("tableCalc") is not None:
            _unsupported("tableCalc")

    for feature in ("referenceLines", "trendLines", "forecast"):
        if sheet.get(feature):
            _unsupported(feature)

    if _has_true_flag(sheet.get("totals")):
        _unsupported("totals")


def _is_primary(pill: Pill, primary_id: str) -> bool:
    datasource = pill.get("datasource")
    return datasource is None or datasource == primary_id


def _filter_field(filter_spec: Dict[str, Any]) -> Pill:
    field = filter_spec.get("field")
    return field if isinstance(field, dict) else {}


def _sort_field(sort_spec: Any) -> Any:
    if not isinstance(sort_spec, dict):
        return sort_spec
    field = sort_spec.get("field")
    if isinstance(field, dict):
        return field.get("field")
    return field


def _primary_sheet(
    sheet: Sheet,
    primary_id: str,
    pills: List[Tuple[Location, Pill]],
) -> Sheet:
    primary = deepcopy(sheet)
    primary.pop("blend", None)

    for shelf in ("columns", "rows"):
        primary[shelf] = [
            pill
            for pill in primary.get(shelf) or []
            if _is_primary(pill, primary_id)
        ]

    marks = primary.get("marks") or {}
    for shelf in _SINGLE_MARK_SHELVES:
        pill = marks.get(shelf)
        if pill is not None and not _is_primary(pill, primary_id):
            marks[shelf] = None
    for shelf in _LIST_MARK_SHELVES:
        if shelf in marks:
            marks[shelf] = [
                pill
                for pill in marks.get(shelf) or []
                if _is_primary(pill, primary_id)
            ]
    primary["marks"] = marks

    primary["filters"] = [
        filter_spec
        for filter_spec in primary.get("filters") or []
        if _is_primary(_filter_field(filter_spec), primary_id)
    ]

    removed_fields = {
        pill.get("field")
        for _, pill in pills
        if not _is_primary(pill, primary_id)
    }
    primary["sort"] = [
        sort_spec
        for sort_spec in primary.get("sort") or []
        if _sort_field(sort_spec) not in removed_fields
    ]
    return primary


def _active_links(
    secondary: Dict[str, Any],
    primary_dimensions: List[Pill],
) -> List[Dict[str, Any]]:
    given_links = secondary.get("links")
    if not given_links:
        links = [
            {"primaryField": pill["field"], "secondaryField": pill["field"]}
            for pill in primary_dimensions
        ]
        if not links:
            raise ValueError(
                "Blending needs a link field in the view: "
                "put a link dimension on the shelves"
            )
        return links

    return [
        link
        for link in given_links
        if link.get("active", True) != False
    ]


def _link_pill(field: str) -> Pill:
    return {
        "field": field,
        "agg": "NONE",
        "discrete": True,
        "date": None,
        "tableCalc": None,
        "alias": None,
    }


def _without_datasource(pill: Pill) -> Pill:
    cleaned = deepcopy(pill)
    cleaned.pop("datasource", None)
    return cleaned


def _false_totals(totals: Any) -> Dict[str, Any]:
    if not isinstance(totals, dict):
        return {}
    return {key: False for key in totals}


def _secondary_sheet(
    sheet: Sheet,
    secondary_id: str,
    links: List[Dict[str, Any]],
    secondary_pills: List[Tuple[Location, Pill]],
) -> Sheet:
    link_fields = {link["secondaryField"] for link in links}
    rows = [_link_pill(link["secondaryField"]) for link in links]
    measures: List[Pill] = []
    dimensions: List[Pill] = []

    for _, pill in secondary_pills:
        if pill.get("agg", "NONE") == "NONE":
            if pill.get("field") in link_fields:
                continue
            cleaned = _without_datasource(pill)
            cleaned["agg"] = "ATTR"
            cleaned["discrete"] = True
            dimensions.append(cleaned)
        else:
            measures.append(_without_datasource(pill))

    rows.extend(measures)
    rows.extend(dimensions)

    filters = []
    for filter_spec in sheet.get("filters") or []:
        field = _filter_field(filter_spec)
        if field.get("datasource") != secondary_id:
            continue
        cleaned_filter = deepcopy(filter_spec)
        cleaned_filter["field"].pop("datasource", None)
        filters.append(cleaned_filter)

    marks = sheet.get("marks") or {}
    return {
        "datasource": secondary_id,
        "columns": [],
        "rows": rows,
        "marks": {"type": deepcopy(marks.get("type"))},
        "filters": filters,
        "measureValues": [],
        "sort": [],
        "totals": _false_totals(sheet.get("totals")),
    }


def plan_blend(sheet: Sheet) -> Dict[str, Any]:
    """Split a blended sheet without mutating the original sheet."""
    pills = iter_pills(sheet)
    _validate(sheet, pills)

    blend = sheet["blend"]
    primary_id = blend["primary"]
    primary_dimensions = [
        pill
        for _, pill in pills
        if _is_primary(pill, primary_id)
        and pill.get("agg", "NONE") == "NONE"
    ]
    primary_dimension_fields = {
        pill.get("field") for pill in primary_dimensions
    }

    secondaries = []
    for secondary in blend.get("secondaries") or []:
        secondary_id = secondary["datasource"]
        secondary_pills = [
            (location, pill)
            for location, pill in pills
            if pill.get("datasource") == secondary_id
        ]
        links = _active_links(secondary, primary_dimensions)

        for link in links:
            primary_field = link["primaryField"]
            if primary_field not in primary_dimension_fields:
                raise ValueError(
                    f"Blending link field {primary_field} must be in the view"
                )

        secondary_sheet = None
        if links:
            secondary_sheet = _secondary_sheet(
                sheet, secondary_id, links, secondary_pills
            )

        secondaries.append(
            {
                "id": secondary_id,
                "sheet": secondary_sheet,
                "links": [
                    (link["primaryField"], link["secondaryField"])
                    for link in links
                ],
                "pills": secondary_pills,
            }
        )

    return {
        "primary_id": primary_id,
        "primary_sheet": _primary_sheet(sheet, primary_id, pills),
        "secondaries": secondaries,
        "pills": pills,
    }
