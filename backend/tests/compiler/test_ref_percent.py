# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ix-engine-pctband: reference lines and bands at a percent of a target (the bullet graph's bands)."""
import pytest

from chartlane.compiler.ref_lines import compute_reference_lines

from .test_ref_lines import data, line

PROFIT = {"field": "Profit", "agg": "AVG"}


def pct(percent, of=None, **extra):
    return dict({"formula": "PERCENT", "percent": percent}, **({"of": of} if of else {}), **extra)


def band(low, high, **changes):
    return line(id="b", kind="band", **dict({"from": low, "to": high}, **changes))


def test_percent_of_a_constant_target_at_table_scope():
    columns, rows = data()
    result = compute_reference_lines([band(pct(60, {"formula": "CONSTANT", "constant": 200}),
                                            pct(80, {"formula": "CONSTANT", "constant": 200}))], columns, rows)
    assert result[0]["values"] == [{"pane": {}, "from": 120.0, "to": 160.0}]


def test_percent_of_a_parameter_and_percent_as_a_parameter():
    columns, rows = data()
    result = compute_reference_lines([line(id="l", formula="PERCENT", percent={"param": "P"},
                                           of={"formula": "CONSTANT", "constant": {"param": "Target"}})],
                                     columns, rows, {"P": 50, "Target": 300})
    assert result[0]["values"][0]["value"] == 150.0


def test_percent_of_a_statistic_of_the_line_measure_default_average():
    columns, rows = data()     # Sales values 10, 20, 30, 60: average 30, max 60
    result = compute_reference_lines([line(id="a", formula="PERCENT", percent=50),
                                      line(id="m", formula="PERCENT", percent=50, of={"formula": "MAX"})], columns, rows)
    assert [r["values"][0]["value"] for r in result] == [15.0, 30.0]


def test_percent_of_another_measure_at_table_scope():
    columns, rows = data()     # Profit values 1..6: max 6, average 3.5
    result = compute_reference_lines([band(pct(60, {"formula": "MAX"}, field=PROFIT),
                                            pct(80, {"formula": "MAX"}, field=PROFIT))], columns, rows)
    [entry] = result[0]["values"]
    assert entry["from"] == pytest.approx(3.6) and entry["to"] == pytest.approx(4.8)


def test_percent_of_another_measure_per_cell_is_the_target_of_each_mark():
    columns, rows = data()
    result = compute_reference_lines([band(pct(60, {"formula": "SUM"}, field=PROFIT), pct(80, {"formula": "SUM"}, field=PROFIT),
                                            scope="cell")], columns, rows)
    entries = result[0]["values"]
    assert [round(e["from"], 6) for e in entries] == [0.6, 1.2, 1.8, 2.4, 3.0, 3.6]
    assert [round(e["to"], 6) for e in entries] == [0.8, 1.6, 2.4, 3.2, 4.0, 4.8]
    assert [e["row"] for e in entries] == list(range(6))


def test_percent_of_another_measure_per_pane_follows_each_pane():
    columns, rows = data()
    result = compute_reference_lines([line(id="p", scope="pane", axis="rows", formula="PERCENT", percent=100,
                                           of={"formula": "MAX"}, field=PROFIT)], columns, rows)
    plain = compute_reference_lines([line(id="m", scope="pane", axis="rows", formula="MAX", field=PROFIT)], columns, rows)
    assert result[0]["values"] == plain[0]["values"] and len(plain[0]["values"]) > 1     # 100% of a pane's max is its max


def test_percent_bands_bad_input_is_a_per_line_error():
    columns, rows = data()
    result = compute_reference_lines([
        line(id="x", formula="PERCENT"),                                        # percent missing
        line(id="y", formula="PERCENT", percent=50, of={"formula": "PERCENT", "percent": 1}),
        line(id="z", formula="PERCENT", percent=50, field={"field": "Nope", "agg": "SUM"}),
    ], columns, rows)
    assert [("error" in r) for r in result] == [True, True, True]
