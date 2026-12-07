# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.compiler.ref_lines import compute_reference_lines


def data():
    columns = [
        {"key": "region", "name": "Region", "field": "Region", "shelf": "columns", "type": "string", "role": "dimension", "discrete": True, "agg": "NONE"},
        {"key": "category", "name": "Category", "field": "Category", "shelf": "columns", "type": "string", "role": "dimension", "discrete": True, "agg": "NONE"},
        {"key": "segment", "name": "Segment", "field": "Segment", "shelf": "rows", "type": "string", "role": "dimension", "discrete": True, "agg": "NONE"},
        {"key": "sales", "name": "Sales", "field": "Sales", "shelf": "rows", "type": "number", "role": "measure", "discrete": False, "agg": "SUM"},
        {"key": "profit", "name": "Profit", "field": "Profit", "shelf": "rows", "type": "number", "role": "measure", "discrete": False, "agg": "AVG"},
    ]
    rows = [
        ["East", "A", "Consumer", 10, 1],
        ["East", "B", "Consumer", 20, 2],
        ["East", "C", "Business", None, 3],
        ["West", "A", "Consumer", 30, 4],
        ["West", "B", "Consumer", "bad", 5],
        ["West", "C", "Business", 60, 6],
    ]
    return columns, rows


def line(**changes):
    spec = {"id": "r", "axis": "rows", "kind": "line", "scope": "table",
            "formula": "AVERAGE", "field": None, "label": "value"}
    spec.update(changes)
    return spec


def test_table_formulas_and_parameter():
    columns, rows = data()
    result = compute_reference_lines([
        line(id="avg"), line(id="median", formula="MEDIAN"),
        line(id="pct", formula="PERCENTILE:25"), line(id="total", formula="TOTAL"),
        line(id="target", formula="CONSTANT", constant={"param": "Target"},
             label="custom", labelText="Target"),
    ], columns, rows, {"Target": 200})
    assert [item["values"][0]["value"] for item in result] == [30.0, 25.0, 17.5, 120, 200]
    assert all(item["values"][0]["pane"] == {} for item in result)
    assert result[-1]["label"] == "Target"


def test_explicit_measure_pill():
    columns, rows = data()
    result = compute_reference_lines([
        line(field={"field": "Profit", "agg": "AVG"})
    ], columns, rows)
    assert result[0]["values"] == [{"pane": {}, "value": 3.5}]


def test_pane_scope_omits_innermost_opposite_dimension():
    columns, rows = data()
    result = compute_reference_lines([line(scope="pane")], columns, rows)
    assert result[0]["values"] == [
        {"pane": {"Region": "East", "Segment": "Consumer"}, "value": 15.0},
        {"pane": {"Region": "East", "Segment": "Business"}, "value": None},
        {"pane": {"Region": "West", "Segment": "Consumer"}, "value": 30.0},
        {"pane": {"Region": "West", "Segment": "Business"}, "value": 60.0},
    ]


def test_cell_scope_and_empty_input():
    columns, rows = data()
    result = compute_reference_lines([line(scope="cell")], columns, rows)
    assert [entry["row"] for entry in result[0]["values"]] == list(range(6))
    assert [entry["value"] for entry in result[0]["values"]] == [10, 20, None, 30, None, 60]
    empty = compute_reference_lines([line()], columns, [])
    assert empty[0]["values"] == [{"pane": {}, "value": None}]


def test_band_defaults_to_min_and_max():
    columns, rows = data()
    result = compute_reference_lines([line(kind="band")], columns, rows)
    assert result[0]["values"] == [{"pane": {}, "from": 10, "to": 60}]


def test_distribution_default_percentiles():
    columns, rows = data()
    result = compute_reference_lines([line(kind="distribution")], columns, rows)
    assert result[0]["values"][0]["values"] == [
        {"percentile": 25, "value": 17.5},
        {"percentile": 50, "value": 25.0},
        {"percentile": 75, "value": 37.5},
    ]


def test_bad_lines_become_errors_and_do_not_stop_processing():
    columns, rows = data()
    result = compute_reference_lines([
        line(id="bad", formula="NOPE"), line(id="missing", axis="columns"),
        None, line(id="ok"),
    ], columns, rows)
    assert [item.get("id") for item in result] == ["bad", "missing", None, "ok"]
    assert all("error" in item for item in result[:3])
    assert result[3]["values"][0]["value"] == 30.0
    assert compute_reference_lines([], columns, rows) == []
    assert compute_reference_lines(None, columns, rows) == []
