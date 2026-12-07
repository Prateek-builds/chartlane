# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Densify compiled sheet results without mutating the input rows."""

from datetime import timedelta
from typing import Any, Dict, List, Set, Tuple

_DATE_PARTS = {"year", "quarter", "month", "week", "day"}
_PART_ALIASES = {"monthyear": "month"}      # the exact "Month / Year" pill is a month truncation
_ZERO_FILL_AGGS = {"SUM", "COUNT", "COUNTD"}


def _shift_months(value: Any, months: int) -> Any:
    month_number = value.year * 12 + value.month - 1 + months
    year, zero_based_month = divmod(month_number, 12)
    return value.replace(year=year, month=zero_based_month + 1)


def _next_period(value: Any, part: str) -> Any:
    if part == "year":
        return value.replace(year=value.year + 1)
    if part == "quarter":
        return _shift_months(value, 3)
    if part == "month":
        return _shift_months(value, 1)
    if part == "week":
        return value + timedelta(days=7)
    return value + timedelta(days=1)


def _periods(start: Any, end: Any, part: str) -> List[Any]:
    periods = []
    current = start
    while current <= end:
        periods.append(current)
        if current == end:
            break
        current = _next_period(current, part)
    return periods


def _bin_starts(start: Any, end: Any, size: Any) -> List[Any]:
    starts = []
    current = start
    integral = (
        isinstance(start, int)
        and isinstance(end, int)
        and isinstance(size, int)
    )
    while current <= end:
        starts.append(current)
        if current == end:
            break
        current = current + size
        if not integral:
            current = round(current, 10)
    return starts


def _measure_fill(column: dict, missing_mode: Any) -> Any:
    agg = str(column.get("agg") or "").strip().upper()
    if missing_mode == "zero" and agg in _ZERO_FILL_AGGS:
        return 0
    return None


def _blank_row(width: int, measures: List[Tuple[int, Any]]) -> List[Any]:
    row = [None] * width
    for index, value in measures:
        row[index] = value
    return row


def densify(columns: list, rows: list, show_empty: dict) -> list:
    options = show_empty or {}
    if not rows:
        return list(rows)

    dimension_indices = [
        index
        for index, column in enumerate(columns)
        if column.get("role") == "dimension"
    ]
    if not dimension_indices:
        return list(rows)

    result = list(rows)
    measures = [
        (index, _measure_fill(column, options.get("missingValues")))
        for index, column in enumerate(columns)
        if column.get("role") == "measure"
    ]

    date_indices = []
    bin_indices = []
    for index in dimension_indices:
        date_spec = columns[index].get("date") or {}
        if (
            date_spec.get("mode") == "trunc"
            and _PART_ALIASES.get(date_spec.get("part"), date_spec.get("part")) in _DATE_PARTS
        ):
            date_indices.append(index)

        bin_spec = columns[index].get("bin") or {}
        size = bin_spec.get("size")
        if (
            isinstance(size, (int, float))
            and not isinstance(size, bool)
            and size > 0
        ):
            bin_indices.append(index)

    only = options.get("only")
    if only is not None:
        # per-pill "Show Missing Values": only the listed pills (by display name) are filled
        date_indices = [i for i in date_indices if columns[i].get("name") in only]
        bin_indices = [i for i in bin_indices if columns[i].get("name") in only]

    if "missingValues" in options:
        for date_index in date_indices:
            # Each date column sees rows added for preceding date columns, but
            # rows added while processing this column do not create new groups.
            source = list(result)
            values = [
                row[date_index] for row in source if row[date_index] is not None
            ]
            if not values:
                continue

            part = columns[date_index]["date"]["part"]
            part = _PART_ALIASES.get(part, part)
            periods = _periods(min(values), max(values), part)
            other_indices = [
                index for index in dimension_indices if index != date_index
            ]
            groups: Dict[Tuple[Any, ...], Set[Any]] = {}

            for row in source:
                combination = tuple(row[index] for index in other_indices)
                existing = groups.setdefault(combination, set())
                if row[date_index] is not None:
                    existing.add(row[date_index])

            for combination, existing in groups.items():
                for period in periods:
                    if period in existing:
                        continue
                    added = _blank_row(len(columns), measures)
                    for index, value in zip(other_indices, combination):
                        added[index] = value
                    added[date_index] = period
                    result.append(added)
                    existing.add(period)

        for bin_index in bin_indices:
            # Use a snapshot so rows added for this bin do not create groups.
            source = list(result)
            values = [
                row[bin_index] for row in source if row[bin_index] is not None
            ]
            if not values:
                continue

            size = columns[bin_index]["bin"]["size"]
            starts = _bin_starts(min(values), max(values), size)
            other_indices = [
                index for index in dimension_indices if index != bin_index
            ]
            groups = {}

            for row in source:
                combination = tuple(row[index] for index in other_indices)
                existing = groups.setdefault(combination, set())
                if row[bin_index] is not None:
                    existing.add(row[bin_index])

            for combination, existing in groups.items():
                for start in starts:
                    if start in existing:
                        continue
                    added = _blank_row(len(columns), measures)
                    for index, value in zip(other_indices, combination):
                        added[index] = value
                    added[bin_index] = start
                    result.append(added)
                    existing.add(start)

    if options.get("columns") or options.get("rows"):
        source = list(result)
        row_dimensions = [
            index
            for index in dimension_indices
            if columns[index].get("shelf") == "rows"
        ]
        column_dimensions = [
            index
            for index in dimension_indices
            if columns[index].get("shelf") == "columns"
        ]

        def key(row: list, indices: List[int]) -> Tuple[Any, ...]:
            return tuple(row[index] for index in indices)

        row_keys = list(
            dict.fromkeys(key(row, row_dimensions) for row in source)
        )
        column_keys = list(
            dict.fromkeys(key(row, column_dimensions) for row in source)
        )
        existing_pairs = {
            (key(row, row_dimensions), key(row, column_dimensions))
            for row in source
        }

        def add_combination(
            row_key: Tuple[Any, ...], column_key: Tuple[Any, ...]
        ) -> None:
            added = _blank_row(len(columns), measures)
            for index, value in zip(row_dimensions, row_key):
                added[index] = value
            for index, value in zip(column_dimensions, column_key):
                added[index] = value
            result.append(added)
            existing_pairs.add((row_key, column_key))

        if options.get("columns"):
            for row_key in row_keys:
                for column_key in column_keys:
                    if (row_key, column_key) not in existing_pairs:
                        add_combination(row_key, column_key)

        if options.get("rows"):
            for column_key in column_keys:
                for row_key in row_keys:
                    if (row_key, column_key) not in existing_pairs:
                        add_combination(row_key, column_key)

    return result
