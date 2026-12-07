# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test: data source filters and start of week (Sheet Spec v0.2, datasources[]).
* A data source filter is applied before everything else (before context filters and FIXED LODs), to every sheet.
* datasources[].startOfWeek sets the first day of the week for DATETRUNC('week'), DATEDIFF('week'), DATEPART('week'/'weekday')
  when the formula passes no start_of_week argument; an explicit argument wins."""
import pytest

from tests.compiler.test_sheet import DS, compile_sheet, field_index, measure, pill, sheet


def wb(calcs=(), **ds_extra):
    d = {"id": DS, "name": "Test Sales"}
    d.update(ds_extra)
    return {"datasources": [d], "calcs": [{"datasource": DS, "name": n, "formula": f} for n, f in calcs], "parameters": []}


def test_datasource_filter_applies_to_every_sheet(engine):
    f = {"field": pill("Region"), "kind": "categorical", "values": ["East", "West"], "exclude": False, "context": False, "show": False}
    r = compile_sheet(wb(filters=[f]), sheet(columns=[pill("Region")], rows=[measure("Sales")]), engine=engine)
    assert sorted(row[field_index(r, "Region")] for row in r["rows"]) == ["East", "West"]


def test_datasource_filter_comes_before_fixed_lod_and_table_scoped_lod(engine):
    f = {"field": pill("Region"), "kind": "categorical", "values": ["East", "West"], "exclude": False, "context": False, "show": False}
    calcs = [("Fixed", "{FIXED [Region] : SUM([Sales])}"), ("All", "{SUM([Sales])}")]
    spec = sheet(columns=[pill("Region")], rows=[measure("Fixed", "AVG"), measure("All", "AVG")])
    r = compile_sheet(wb(calcs, filters=[f]), spec, engine=engine)
    i = {row[field_index(r, "Region")]: row for row in r["rows"]}
    assert set(i) == {"East", "West"}
    assert i["East"][field_index(r, "All")] == pytest.approx(1200.0)   # 600 + 600, not the 2210 of the whole table


def test_datasource_filter_then_sheet_filter_both_apply(engine):
    ds_f = {"field": pill("Region"), "kind": "categorical", "values": ["East", "West", "South"], "exclude": False, "context": False, "show": False}
    sh_f = {"field": pill("Category"), "kind": "categorical", "values": ["Furniture"], "exclude": False, "context": False, "show": False}
    r = compile_sheet(wb(filters=[ds_f]), sheet(columns=[pill("Region")], rows=[measure("Sales")], filters=[sh_f]), engine=engine)
    got = {row[field_index(r, "Region")]: row[field_index(r, "Sales")] for row in r["rows"]}
    assert got == {"East": pytest.approx(300.0), "West": pytest.approx(150.0), "South": pytest.approx(120.0)}


def _week_starts(engine, start_of_week, formula):
    kw = {"startOfWeek": start_of_week} if start_of_week else {}
    r = compile_sheet(wb([("Wk", formula)], **kw), sheet(columns=[pill("Wk")], rows=[measure("Sales")]), engine=engine)
    return {str(row[field_index(r, "Wk")])[:10] for row in r["rows"]}


def test_datetrunc_week_default_sunday_and_monday_setting(engine):
    # order 1 is Thu 2023-01-05
    assert "2023-01-01" in _week_starts(engine, None, "DATETRUNC('week', [Order Date])")
    assert "2023-01-01" in _week_starts(engine, "sunday", "DATETRUNC('week', [Order Date])")
    assert "2023-01-02" in _week_starts(engine, "monday", "DATETRUNC('week', [Order Date])")


def test_explicit_argument_beats_the_data_source_setting(engine):
    assert "2023-01-01" in _week_starts(engine, "monday", "DATETRUNC('week', [Order Date], 'sunday')")


def test_datediff_week_uses_the_setting(engine):
    # Sun 2023-01-01 -> Mon 2023-01-02: same week when weeks start Sunday (0), different weeks when they start Monday (1)
    f = "DATEDIFF('week', #2023-01-01#, #2023-01-02#)"
    def val(sow):
        kw = {"startOfWeek": sow} if sow else {}
        r = compile_sheet(wb([("D", f)], **kw), sheet(columns=[pill("Region")], rows=[measure("D", "MAX")]), engine=engine)
        return r["rows"][0][field_index(r, "D")]
    assert val(None) == 0 and val("sunday") == 0 and val("monday") == 1
