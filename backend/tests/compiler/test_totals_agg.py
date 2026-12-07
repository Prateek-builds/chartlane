# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.totals_agg import apply_total_aggregation


def _col(key, role, type_, table_calc=None):
    return {
        "key": key, "name": key, "field": key, "shelf": "rows",
        "type": type_, "role": role, "discrete": role == "dimension",
        "agg": "NONE" if role == "dimension" else "SUM",
        "tableCalc": table_calc,
    }


def _data():
    columns = [
        _col("Region", "dimension", "string"),
        _col("Category", "dimension", "string"),
        _col("Sales", "measure", "number"),
        _col("Profit", "measure", "number"),
        _col("Label", "measure", "string"),
        _col("Rank", "measure", "number", {"type": "running_total"}),
    ]
    rows = [
        ["East", "A", 10, 1, "e0", 100],
        ["East", "A", None, 3, "e1", 101],
        ["East", "B", 20, None, "e2", 102],
        ["West", "A", 30, 5, "w0", 103],
        ["West", "B", None, 7, "w1", 104],
    ]
    grand = [[900, 800, "grand-label", 700]]
    sub = [
        ["East", None, 90, 80, "east-label", 70],
        ["West", None, 91, 81, "west-label", 71],
        ["East", "A", 92, 82, "east-a-label", 72],
    ]
    return columns, rows, grand, sub


def test_auto_preserves_values_and_returns_new_lists():
    columns, rows, grand, sub = _data()
    new_grand, new_sub = apply_total_aggregation("auto", columns, rows, grand, sub)
    assert new_grand == grand and new_sub == sub
    assert new_grand is not grand
    assert new_sub is not sub
    assert new_grand[0] is not grand[0]
    assert new_sub[0] is not sub[0]


def test_sum_recomputes_totals_and_preserves_other_columns():
    columns, rows, grand, sub = _data()
    new_grand, new_sub = apply_total_aggregation("sum", columns, rows, grand, sub)
    assert new_grand == [[60, 16, "grand-label", 700]]
    assert new_sub == [
        ["East", None, 30, 4, "east-label", 70],
        ["West", None, 30, 12, "west-label", 71],
        ["East", "A", 10, 4, "east-a-label", 72],
    ]
    assert grand == [[900, 800, "grand-label", 700]]
    assert sub[0][2:4] == [90, 80]


def test_avg_min_and_max_skip_nulls():
    expected = {
        "avg": ([20.0, 4.0], [[15.0, 2.0], [30.0, 6.0], [10.0, 2.0]]),
        "min": ([10, 1], [[10, 1], [30, 5], [10, 1]]),
        "max": ([30, 7], [[20, 3], [30, 7], [10, 3]]),
    }
    for mode, (grand_values, subtotal_values) in expected.items():
        columns, rows, grand, sub = _data()
        new_grand, new_sub = apply_total_aggregation(mode, columns, rows, grand, sub)
        assert new_grand[0][:2] == grand_values
        assert [row[2:4] for row in new_sub] == subtotal_values


def test_no_contributing_values_produces_none():
    columns = [_col("D", "dimension", "string"), _col("M", "measure", "real")]
    rows = [["A", None], ["A", None], ["B", None]]
    new_grand, new_sub = apply_total_aggregation(
        "sum", columns, rows, [[8]], [["A", 7], ["B", 8], ["C", 9]]
    )
    assert new_grand == [[None]]
    assert new_sub == [["A", None], ["B", None], ["C", None]]


def test_unknown_mode_raises_value_error():
    try:
        apply_total_aggregation("median", [], [], [], [])
    except ValueError:
        pass
    else:
        assert False, "unknown aggregation mode must raise ValueError"
