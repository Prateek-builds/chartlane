# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Join blended query results onto the primary result."""

from typing import Any, Dict, List, Optional, Sequence, Tuple


Column = Dict[str, Any]
Pill = Dict[str, Any]
Row = Sequence[Any]


def _agg(value: Any) -> str:
    return str(value or "NONE").upper()


def _secondary_id(secondary: Dict[str, Any]) -> Any:
    for key in ("id", "datasource", "secondary_id", "datasource_id"):
        if secondary.get(key) is not None:
            return secondary[key]
    return None


def _pill_source(pill: Pill, primary_id: Any) -> Any:
    if pill.get("datasource") is not None:
        return pill["datasource"]
    if pill.get("source") is not None:
        return pill["source"]
    return primary_id


def _sheet_pills(secondary: Dict[str, Any]) -> List[Pill]:
    """Return secondary query pills in result-column order."""
    sheet = secondary.get("sheet") or secondary.get("query_sheet") or {}
    pills: List[Pill] = []
    for shelf in ("columns", "rows", "measureValues"):
        shelf_pills = sheet.get(shelf) or []
        if isinstance(shelf_pills, dict):
            shelf_pills = shelf_pills.get("pills") or []
        for pill in shelf_pills:
            if isinstance(pill, dict):
                copied = dict(pill)
                copied.setdefault("shelf", shelf)
                pills.append(copied)

    if not pills:
        raw_pills = sheet.get("pills") or secondary.get("pills") or []
        for pill in raw_pills:
            if isinstance(pill, dict):
                pills.append(dict(pill))
    return pills


def _column_from_pill(pill: Pill) -> Column:
    field = pill.get("field")
    agg = _agg(pill.get("agg"))
    discrete = pill.get("discrete")
    if discrete is None:
        discrete = agg in ("NONE", "ATTR")

    name = pill.get("alias") or pill.get("name")
    if not name:
        name = str(field) if agg == "NONE" else "{}({})".format(agg, field)

    column: Column = {
        "key": pill.get("key") or name,
        "name": name,
        "field": field,
        "shelf": pill.get("shelf") or "rows",
        "role": "dimension" if discrete or agg == "ATTR" else "measure",
        "agg": agg,
    }
    for key in ("date", "tableCalc", "alias", "discrete"):
        if key in pill:
            column[key] = pill[key]
    return column


def _find_dimension(columns: Sequence[Column], field: Any) -> Optional[int]:
    for index, column in enumerate(columns):
        if column.get("role") == "dimension" and column.get("field") == field:
            return index
    return None


def _row_value(row: Row, index: int) -> Any:
    return row[index] if index < len(row) else None


def _row_key(row: Row, indexes: Sequence[int]) -> Tuple[Any, ...]:
    return tuple(_row_value(row, index) for index in indexes)


def _prepare_secondary(
    secondary: Dict[str, Any],
    result: Optional[Dict[str, Any]],
    primary_result: Dict[str, Any],
) -> Dict[str, Any]:
    """Build secondary output columns and one appended value list per primary row."""
    sheet_pills = _sheet_pills(secondary)
    if result is None:
        columns = [_column_from_pill(pill) for pill in sheet_pills]
    else:
        columns = [dict(column) for column in (result.get("columns") or [])]

    links = list(secondary.get("links") or [])
    link_indexes = set()
    for link in links:
        index = _find_dimension(columns, link.get("secondaryField"))
        if index is not None:
            link_indexes.add(index)

    output_indexes = [
        index for index in range(len(columns)) if index not in link_indexes
    ]
    output_columns = [dict(columns[index]) for index in output_indexes]
    primary_rows = primary_result.get("rows") or []
    active_links = [link for link in links if link.get("active", True)]

    if result is None or not active_links:
        values = [
            [None for _ in output_indexes]
            for _ in primary_rows
        ]
    else:
        primary_columns = primary_result.get("columns") or []
        primary_link_indexes = []
        secondary_link_indexes = []
        for link in active_links:
            primary_field = link.get("primaryField")
            secondary_field = link.get("secondaryField")
            primary_index = _find_dimension(primary_columns, primary_field)
            if primary_index is None:
                raise ValueError(
                    "Blend link field {!r} is missing from the primary result".format(
                        primary_field
                    )
                )
            secondary_index = _find_dimension(columns, secondary_field)
            if secondary_index is None:
                raise ValueError(
                    "Blend link field {!r} is missing from the secondary result".format(
                        secondary_field
                    )
                )
            primary_link_indexes.append(primary_index)
            secondary_link_indexes.append(secondary_index)

        lookup: Dict[Tuple[Any, ...], Row] = {}
        for row in result.get("rows") or []:
            key = _row_key(row, secondary_link_indexes)
            if key not in lookup:
                lookup[key] = row

        values = []
        for primary_row in primary_rows:
            key = _row_key(primary_row, primary_link_indexes)
            matched = lookup.get(key)
            if matched is None:
                values.append([None for _ in output_indexes])
            else:
                values.append(
                    [_row_value(matched, index) for index in output_indexes]
                )

    return {
        "id": _secondary_id(secondary),
        "columns": output_columns,
        "values": values,
        "links": links,
        "sheet_pills": sheet_pills,
    }


def _matching_secondary_column(info: Dict[str, Any], pill: Pill) -> Optional[int]:
    field = pill.get("field")
    original_agg = _agg(pill.get("agg"))
    candidates = [original_agg]
    # Non-link secondary dimensions are converted to ATTR by the blend planner.
    if original_agg == "NONE":
        candidates.append("ATTR")

    for wanted_agg in candidates:
        for index, column in enumerate(info["columns"]):
            if (
                column.get("field") == field
                and _agg(column.get("agg")) == wanted_agg
            ):
                return index
    return None


def _is_secondary_link_pill(info: Dict[str, Any], pill: Pill) -> bool:
    if _agg(pill.get("agg")) not in ("NONE", "ATTR"):
        return False
    return any(
        link.get("secondaryField") == pill.get("field")
        for link in info["links"]
    )


def _expected_sheet_pill(info: Dict[str, Any], pill: Pill) -> Pill:
    original_agg = _agg(pill.get("agg"))
    for candidate in info["sheet_pills"]:
        if candidate.get("field") != pill.get("field"):
            continue
        candidate_agg = _agg(candidate.get("agg"))
        if candidate_agg == original_agg or (
            original_agg == "NONE" and candidate_agg == "ATTR"
        ):
            return candidate
    return pill


def _append_empty_column(
    columns: List[Column], rows: List[List[Any]], column: Column
) -> int:
    columns.append(column)
    for row in rows:
        row.append(None)
    return len(columns) - 1


def join_blend(
    plan: Dict[str, Any],
    primary_result: Dict[str, Any],
    secondary_results: Sequence[Optional[Dict[str, Any]]],
) -> Dict[str, Any]:
    """Left-join secondary results and restore the sheet's original pill order."""
    primary_id = plan["primary_id"]
    primary_columns = primary_result.get("columns") or []
    wide_columns = [dict(column) for column in primary_columns]
    wide_rows = [list(row) for row in (primary_result.get("rows") or [])]

    secondary_results = list(secondary_results or [])
    infos: List[Dict[str, Any]] = []
    infos_by_id: Dict[Any, Dict[str, Any]] = {}

    for index, secondary in enumerate(plan.get("secondaries") or []):
        result = (
            secondary_results[index]
            if index < len(secondary_results)
            else None
        )
        info = _prepare_secondary(secondary, result, primary_result)
        info["start"] = len(wide_columns)
        wide_columns.extend(dict(column) for column in info["columns"])
        for wide_row, extra_values in zip(wide_rows, info["values"]):
            wide_row.extend(extra_values)
        infos.append(info)
        infos_by_id[info["id"]] = info

    final_indexes: List[int] = []
    final_columns: List[Column] = []
    primary_position = 0

    for pill in plan.get("pills") or []:
        source = _pill_source(pill, primary_id)
        if source == primary_id:
            if primary_position >= len(primary_columns):
                raise ValueError(
                    "Primary result has no column for pill {!r}".format(
                        pill.get("field")
                    )
                )
            column_index = primary_position
            primary_position += 1
            output_source = primary_id
        else:
            info = infos_by_id.get(source)
            if info is None:
                raise ValueError(
                    "Blend plan has no secondary {!r}".format(source)
                )
            local_index = _matching_secondary_column(info, pill)
            if local_index is None:
                if _is_secondary_link_pill(info, pill):
                    continue
                expected = _column_from_pill(
                    _expected_sheet_pill(info, pill)
                )
                column_index = _append_empty_column(
                    wide_columns, wide_rows, expected
                )
            else:
                column_index = info["start"] + local_index
            output_source = info["id"]

        column = dict(wide_columns[column_index])
        column["source"] = output_source
        final_columns.append(column)
        final_indexes.append(column_index)

    final_rows = [
        [_row_value(row, index) for index in final_indexes]
        for row in wide_rows
    ]

    all_results: List[Dict[str, Any]] = [primary_result]
    all_results.extend(
        result for result in secondary_results if result is not None
    )
    warnings: List[Any] = []
    for result in all_results:
        warnings.extend(result.get("warnings") or [])

    return {
        "columns": final_columns,
        "rows": final_rows,
        "measureNames": primary_result.get("measureNames", []),
        "totals": {"grand": [], "sub": []},
        "sql": "\n-- blended\n".join(
            str(result.get("sql") or "") for result in all_results
        ),
        "ms": sum(result.get("ms") or 0 for result in all_results),
        "warnings": warnings,
    }
