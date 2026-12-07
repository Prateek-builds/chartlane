# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.densify import densify


def test_integer_bins_fill_each_group_and_keep_the_null_bin():
    columns = [
        {"role": "dimension", "bin": {"size": 10}},
        {"role": "dimension"},
        {"role": "measure", "agg": "SUM"},
    ]
    rows = [
        [0, "A", 1],
        [20, "A", 2],
        [10, "B", 3],
        [None, "B", 4],
    ]
    snapshot = [row[:] for row in rows]

    result = densify(columns, rows, {"missingValues": "zero"})

    assert result[:4] == snapshot
    assert result[4:] == [
        [10, "A", 0],
        [0, "B", 0],
        [20, "B", 0],
    ]
    assert all(row[0] is None or type(row[0]) is int for row in result)
    assert rows == snapshot
    assert densify(columns, rows, {}) == rows


def test_float_bins_are_rounded_and_respect_measure_aggregation():
    columns = [
        {"role": "dimension", "bin": {"size": 0.1}},
        {"role": "measure", "agg": "COUNT"},
        {"role": "measure", "agg": "AVG"},
    ]
    rows = [[0.0, 1, 10.0], [0.3, 2, 30.0]]

    result = densify(columns, rows, {"missingValues": "zero"})

    assert result[2:] == [
        [0.1, 0, None],
        [0.2, 0, None],
    ]
