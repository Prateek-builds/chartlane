# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""compile_sheet returns v0.2 computed values: reference lines, axes, totals aggregation/position."""
import pytest

from chartlane.compiler.sheet import compile_sheet

from .test_sheet import measure, pill, sheet, workbook

REGION_SUMS = {"East": 600.0, "West": 600.0, "South": 700.0, "North": 310.0}


def _spec(**extra):
    spec = sheet(columns=[pill("Region")], rows=[measure("Sales")], totals={"grandRow": True})
    spec.update(extra)
    return spec


def test_reference_line_average_over_the_table(engine):
    line = {"id": "avg", "axis": "rows", "kind": "line", "scope": "table", "formula": "AVERAGE",
            "field": {"field": "Sales", "agg": "SUM"}}
    result = compile_sheet(workbook(), _spec(referenceLines=[line]), engine=engine)
    (entry,) = result["referenceLines"]
    assert entry["id"] == "avg"
    assert entry["values"][0]["value"] == pytest.approx(sum(REGION_SUMS.values()) / 4)


def test_reference_line_constant_from_a_parameter(engine):
    line = {"id": "target", "axis": "rows", "kind": "line", "scope": "table", "formula": "CONSTANT", "constant": {"param": "Target"}}
    wb = workbook(parameters=[{"name": "Target", "type": "real", "value": 500.0}])
    result = compile_sheet(wb, _spec(referenceLines=[line]), engine=engine)
    assert result["referenceLines"][0]["values"][0]["value"] == 500.0


def test_axes_are_resolved_and_fixed_ranges_kept(engine):
    result = compile_sheet(workbook(), _spec(axes={"rows": {"range": "auto"}}, marks=_spec()["marks"]), engine=engine)
    axis = result["axes"]["rows"]
    assert axis["min"] <= 310.0 and axis["max"] >= 700.0
    fixed = compile_sheet(workbook(), _spec(axes={"rows": {"range": "fixed", "min": 0, "max": 1000}}), engine=engine)
    assert (fixed["axes"]["rows"]["min"], fixed["axes"]["rows"]["max"]) == (0, 1000)


def test_totals_aggregation_and_position(engine):
    auto = compile_sheet(workbook(), _spec(), engine=engine)
    assert auto["totals"]["grand"] == [[None, pytest.approx(2210.0)]]       # the same layout as a detail row (Region, SUM(Sales))
    assert "position" not in auto["totals"]
    averaged = compile_sheet(workbook(), _spec(totals={"grandRow": True, "aggregation": "avg", "position": "before"}), engine=engine)
    assert averaged["totals"]["grand"][0][1] == pytest.approx(sum(REGION_SUMS.values()) / 4)
    assert averaged["totals"]["position"] == "before"
    assert averaged["totals"]["aggregation"] == "avg"


def test_totals_with_only_a_table_calc_measure_do_not_crash(engine):
    tc = {"type": "running_total", "agg": "SUM", "computeUsing": "table_across"}
    spec = sheet(columns=[pill("Region")], rows=[measure("Sales", table_calc=tc)], totals={"grandRow": True, "subtotals": True})
    result = compile_sheet(workbook(), spec, engine=engine)
    assert len(result["rows"]) == 4 and result["totals"]["grand"] == []
