# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from datetime import date, datetime

from chartlane.compiler.densify import densify


def test_missing_months_are_filled_per_dimension_combination():
    columns = [
        {
            "key": "d",
            "role": "dimension",
            "shelf": "other",
            "date": {"part": "month", "mode": "trunc"},
        },
        {"key": "g", "role": "dimension", "shelf": "other"},
        {"key": "v", "role": "measure", "agg": "SUM"},
    ]
    rows = [
        [date(2024, 1, 1), "A", 1],
        [date(2024, 3, 1), "A", 3],
        [date(2024, 3, 1), "B", 4],
    ]
    snapshot = [row[:] for row in rows]

    result = densify(columns, rows, {"missingValues": "zero"})

    assert result[:3] == snapshot
    assert all(result[index] is rows[index] for index in range(3))
    assert result[3:] == [
        [date(2024, 2, 1), "A", 0],
        [date(2024, 1, 1), "B", 0],
        [date(2024, 2, 1), "B", 0],
    ]
    assert rows == snapshot

    untouched = densify(columns, rows, {})
    assert untouched == rows
    assert untouched is not rows


def test_quarter_gaps_keep_datetime_and_respect_aggregation():
    columns = [
        {"role": "dimension", "date": {"part": "quarter", "mode": "trunc"}},
        {"role": "measure", "agg": "AVG"},
        {"role": "measure", "agg": "COUNTD"},
        {"role": "measure"},
    ]
    rows = [
        [datetime(2024, 1, 1), 10.0, 2, 8],
        [datetime(2024, 7, 1), 20.0, 4, 9],
    ]

    gaps = densify(columns, rows, {"missingValues": "gaps"})
    assert gaps[2] == [datetime(2024, 4, 1), None, None, None]
    zeros = densify(columns, rows, {"missingValues": "zero"})
    assert zeros[2] == [datetime(2024, 4, 1), None, 0, None]


def test_show_empty_columns_and_rows_use_existing_key_domain():
    columns = [
        {"role": "dimension", "shelf": "rows"},
        {"role": "dimension", "shelf": "columns"},
        {"role": "measure", "agg": "SUM"},
    ]
    rows = [["a", "x", 1], ["b", "y", 2]]

    by_columns = densify(
        columns, rows, {"columns": True, "missingValues": "zero"}
    )
    assert by_columns[2:] == [["a", "y", 0], ["b", "x", 0]]
    by_rows = densify(columns, rows, {"rows": True})
    assert by_rows[2:] == [["b", "x", None], ["a", "y", None]]


def test_no_dimensions_or_rows_returns_a_new_outer_list():
    columns = [{"role": "measure", "agg": "SUM"}]
    rows = [[3]]
    result = densify(columns, rows, {"missingValues": "zero"})
    assert result == rows
    assert result is not rows
    assert result[0] is rows[0]

    empty = []
    empty_result = densify([], empty, {})
    assert empty_result == []
    assert empty_result is not empty
