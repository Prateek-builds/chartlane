# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.axes import resolve_axes


def column(name, shelf, role="measure"):
    return {
        "key": name,
        "name": name,
        "field": name,
        "shelf": shelf,
        "type": "number" if role == "measure" else "string",
        "role": role,
        "discrete": False,
        "agg": "SUM" if role == "measure" else "NONE",
    }


def test_auto_fixed_named_and_skipped_keys():
    columns = [
        column("Category", "rows", "dimension"),
        column("SUM(Sales)", "rows"),
        column("SUM(Profit)", "columns"),
    ]
    rows = [["A", 10, -5], ["B", None, 15], ["C", 30, None]]
    axes = {
        "rows": {"range": "auto"},
        "columns": {"range": "fixed", "min": 0, "max": None},
        "SUM(Sales)": {"range": "auto"},
        "Category": {"range": "auto"},
        "missing": {"range": "auto"},
    }
    assert resolve_axes(axes, columns, rows) == {
        "rows": {"min": 10, "max": 30, "measures": ["SUM(Sales)"],
                 "synchronized": False, "fixed": False},
        "columns": {"min": 0, "max": 15, "measures": ["SUM(Profit)"],
                    "synchronized": False, "fixed": True},
        "SUM(Sales)": {"min": 10, "max": 30, "measures": ["SUM(Sales)"],
                       "synchronized": False, "fixed": False},
    }


def test_bar_and_area_include_zero_only_for_auto_ranges():
    columns = [column("SUM(Sales)", "rows")]
    axes = {"rows": {"range": "auto"}}
    positive = [[5], [None], [20]]
    assert resolve_axes(axes, columns, positive, "bar")["rows"]["min"] == 0
    assert resolve_axes(axes, columns, positive)["rows"]["min"] == 5
    negative = [[-8], [-3]]
    area = resolve_axes(axes, columns, negative, "area")["rows"]
    assert (area["min"], area["max"]) == (-8, 0)
    fixed = resolve_axes({"rows": {"range": "fixed"}}, columns, positive, "bar")
    assert (fixed["rows"]["min"], fixed["rows"]["max"]) == (5, 20)


def test_log_range_uses_smallest_positive_value():
    columns = [column("SUM(Sales)", "rows")]
    rows = [[-4], [0], [2], [8], [None]]
    axis = resolve_axes(
        {"rows": {"scale": "log"}}, columns, rows, "bar"
    )["rows"]
    assert (axis["min"], axis["max"]) == (2, 8)
    empty = resolve_axes({"rows": {}}, columns, [[None], [None]])["rows"]
    assert (empty["min"], empty["max"]) == (None, None)
    non_positive = resolve_axes({"rows": {"scale": "log"}}, columns, [[-2], [0]])
    assert (non_positive["rows"]["min"], non_positive["rows"]["max"]) == (None, None)


def test_synchronize_unions_dual_axis_measures():
    columns = [
        column("SUM(Sales)", "rows"),
        column("SUM(Profit)", "rows"),
        column("SUM(Quantity)", "columns"),
    ]
    rows = [[100, -20, 1000], [200, 40, None]]
    axes = {
        "SUM(Profit)": {"synchronize": True},
        "rows": {"synchronize": True},
    }
    result = resolve_axes(axes, columns, rows)
    for key in ("SUM(Profit)", "rows"):
        assert result[key] == {
            "min": -20, "max": 200,
            "measures": ["SUM(Sales)", "SUM(Profit)"],
            "synchronized": True, "fixed": False,
        }


def test_fixed_bounds_survive_without_data():
    columns = [column("SUM(Sales)", "rows")]
    axes = {
        "rows": {"range": "auto"},
        "SUM(Sales)": {"range": "fixed", "min": -2, "max": 8},
    }
    result = resolve_axes(axes, columns, [[None]])
    assert (result["rows"]["min"], result["rows"]["max"]) == (None, None)
    assert (result["SUM(Sales)"]["min"], result["SUM(Sales)"]["max"]) == (-2, 8)
