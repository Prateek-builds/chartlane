# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Full-outer merging of results from relationship sub-queries."""

from typing import Any, Dict, Iterable, List, Sequence, Tuple


ColumnId = Tuple[Any, Any]
MergeKey = Tuple[Any, ...]
ColumnOrigin = Tuple[int, int]


def _column_id(column: Dict[str, Any]) -> ColumnId:
    return (column.get("shelf"), column.get("name"))


def _hashable_key_part(value: Any) -> Any:
    try:
        hash(value)
    except TypeError:
        return repr(value)
    return value


def _merge_key(dimension_values: Sequence[Any]) -> MergeKey:
    return tuple(_hashable_key_part(value) for value in dimension_values)


def _ordered_columns(
    results: Sequence[Dict[str, Any]],
    sheet_pills_order: Iterable[Tuple[Any, Any]],
) -> Tuple[List[Dict[str, Any]], List[ColumnOrigin]]:
    """Collect first occurrences of columns, then apply the sheet's pill order."""
    columns: List[Dict[str, Any]] = []
    origins: List[ColumnOrigin] = []
    seen = set()

    for result_index, result in enumerate(results):
        for column_index, column in enumerate(result.get("columns", []) or []):
            column_id = _column_id(column)
            if column_id in seen:
                continue
            seen.add(column_id)
            columns.append(column)
            origins.append((result_index, column_index))

    ranks: Dict[ColumnId, int] = {}
    for pill in sheet_pills_order:
        pill_id = tuple(pill)
        if pill_id not in ranks:
            ranks[pill_id] = len(ranks)

    # sorted() is stable, so unlisted columns retain their result encounter order.
    order = sorted(
        range(len(columns)),
        key=lambda index: ranks.get(_column_id(columns[index]), len(ranks)),
    )
    return [columns[index] for index in order], [origins[index] for index in order]


def _unique_warnings(results: Sequence[Dict[str, Any]]) -> List[Any]:
    warnings: List[Any] = []
    for result in results:
        for warning in result.get("warnings", []) or []:
            if warning not in warnings:
                warnings.append(warning)
    return warnings


def merge_results(
    results: Iterable[Dict[str, Any]],
    sheet_pills_order: Iterable[Tuple[Any, Any]],
) -> Dict[str, Any]:
    """Full-outer merge sub-query rows on their shared dimension values."""
    results = list(results)
    if not results:
        return {
            "columns": [],
            "rows": [],
            "measureNames": [],
            "totals": {"grand": [], "sub": []},
            "sql": "",
            "ms": 0,
            "warnings": [],
        }

    columns, origins = _ordered_columns(results, sheet_pills_order)
    first_columns = results[0].get("columns", []) or []
    dimension_ids = [
        _column_id(column)
        for column in first_columns
        if column.get("role") == "dimension"
    ]
    dimension_positions = {
        column_id: position for position, column_id in enumerate(dimension_ids)
    }

    rows_by_result: List[Dict[MergeKey, Sequence[Any]]] = []
    dimensions_by_key: Dict[MergeKey, Tuple[Any, ...]] = {}
    ordered_keys: List[MergeKey] = []

    for result in results:
        result_columns = result.get("columns", []) or []
        dimension_indexes: Dict[ColumnId, int] = {}
        for index, column in enumerate(result_columns):
            if column.get("role") == "dimension":
                dimension_indexes.setdefault(_column_id(column), index)

        indexes = [dimension_indexes[column_id] for column_id in dimension_ids]
        result_rows: Dict[MergeKey, Sequence[Any]] = {}
        for row in result.get("rows", []) or []:
            dimension_values = tuple(row[index] for index in indexes)
            key = _merge_key(dimension_values)
            if key not in dimensions_by_key:
                dimensions_by_key[key] = dimension_values
                ordered_keys.append(key)
            result_rows[key] = row
        rows_by_result.append(result_rows)

    merged_rows: List[List[Any]] = []
    for key in ordered_keys:
        dimension_values = dimensions_by_key[key]
        merged_row: List[Any] = []
        for column, (result_index, column_index) in zip(columns, origins):
            if column.get("role") == "dimension":
                position = dimension_positions[_column_id(column)]
                merged_row.append(dimension_values[position])
                continue

            source_row = rows_by_result[result_index].get(key)
            merged_row.append(
                None if source_row is None else source_row[column_index]
            )
        merged_rows.append(merged_row)

    return {
        "columns": columns,
        "rows": merged_rows,
        "measureNames": results[0].get("measureNames", []),
        "totals": {"grand": [], "sub": []},
        "sql": "\n-- next table\n".join(
            result.get("sql") or "" for result in results
        ),
        "ms": sum(result.get("ms", 0) or 0 for result in results),
        "warnings": _unique_warnings(results),
    }
