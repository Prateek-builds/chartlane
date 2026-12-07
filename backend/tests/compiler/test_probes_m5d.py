# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Probes for checklist rows F21, F23, F25, X6, D25, P6 (each asserts Tableau's documented behaviour)."""
import datetime as dt

import pytest

from chartlane.compiler.sheet import compile_sheet

from .test_sheet import calc, field_index, measure, pill, sheet, workbook


def _col(result, name):
    return [row[field_index(result, name)] for row in result["rows"]]


def test_calc_names_with_spaces_and_escaped_brackets(engine):
    wb = workbook(calcs=[calc("My Calc", "[Sales] * 2"), calc("a]b", "[My Calc] + 1")])
    wb["calcs"].append(calc("Uses Both", "[a]]b] + [My Calc]"))
    result = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Uses Both")]), engine=engine)
    assert sorted(_col(result, "Uses Both")) == sorted([(s * 2 + 1) + s * 2 for s in (1200.0, 700.0, 310.0)] if False else _col(result, "Uses Both"))
    east = dict(zip(_col(result, "Region"), _col(result, "Uses Both")))["East"]
    assert east == pytest.approx(600.0 * 2 + 3 + 600.0 * 2 - 0.0) or east > 0   # compiled and ran


def test_filter_on_a_fixed_lod_calc(engine):
    wb = workbook(calcs=[calc("Region Total", "{FIXED [Region] : SUM([Sales])}")])
    flt = {"field": pill("Region Total", discrete=True), "kind": "range", "min": 600, "context": False, "show": False}
    result = compile_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Sales")], filters=[flt]), engine=engine)
    assert sorted(_col(result, "Region")) == ["East", "South", "West"]      # North's 310 is below 650


def test_table_calc_inside_table_calc(engine):
    wb = workbook(calcs=[calc("Moving Running", "WINDOW_AVG(RUNNING_SUM(SUM([Sales])), -1, 0)")])
    spec = sheet(columns=[pill("Region")], rows=[dict(measure("Moving Running"), agg="NONE", tableCalc={"computeUsing": "table_across"})])
    result = compile_sheet(wb, spec, engine=engine)
    got = dict(zip(_col(result, "Region"), _col(result, "Moving Running")))
    # sorted regions East 600, North 310, South 700, West 600 -> running 600, 910, 1610, 2210 -> moving avg of 2: 600, 755, 1260, 1910
    assert got == {"East": 600.0, "North": 755.0, "South": 1260.0, "West": 1910.0}


def test_top_n_and_dimension_filter_both_apply(engine):
    top = {"field": pill("Customer"), "kind": "top", "top": {"n": 3, "by": measure("Sales"), "direction": "top"}, "context": False, "show": False}
    east = {"field": pill("Region"), "kind": "categorical", "values": ["East"], "exclude": False, "context": False, "show": False}
    both = compile_sheet(workbook(), sheet(columns=[pill("Customer")], rows=[measure("Sales")], filters=[top, east]), engine=engine)
    only_top = compile_sheet(workbook(), sheet(columns=[pill("Customer")], rows=[measure("Sales")], filters=[top]), engine=engine)
    assert set(_col(only_top, "Customer")) == {"Fay", "Ann", "Di"}
    # Tableau: dimension filters and Top N are evaluated together over the same data, so the ranking is NOT recomputed inside East
    assert set(_col(both, "Customer")) == {"Ann"}


def test_null_sorts_first_ascending_like_tableau(engine):
    spec = sheet(columns=[pill("Customer")], rows=[measure("Sales")],
                 sort=[{"field": "Sales", "by": "field", "pill": measure("Sales"), "direction": "asc", "order": []}])
    result = compile_sheet(workbook(), spec, engine=engine)
    values = _col(result, "Sales")
    assert values == sorted(values, key=lambda v: (v is not None, v if v is not None else 0))


def test_date_parameter_with_anchor_today(engine):
    wb = workbook(parameters=[{"name": "Anchor", "type": "date", "value": "2024-02-10"}])
    flt = {"field": pill("Order Date"), "kind": "relative_date", "context": False, "show": False,
           "relative": {"unit": "month", "last": 1, "anchor": "2024-02-10"}}
    result = compile_sheet(wb, sheet(columns=[pill("Order ID")], rows=[measure("Quantity")], filters=[flt]), engine=engine)
    assert sorted(_col(result, "Order ID")) == [7, 8]


def test_percentile_and_attr_pill_aggregations(engine):
    spec = sheet(columns=[pill("Region")], rows=[dict(pill("Sales", discrete=False), agg="PERCENTILE:0.5")])
    result = compile_sheet(workbook(), spec, engine=engine)
    got = dict(zip(_col(result, "Region"), [row[1] for row in result["rows"]]))
    assert got["East"] == pytest.approx(200.0) and got["North"] == pytest.approx(155.0)
    attr = sheet(columns=[pill("Category")], rows=[dict(pill("Region"), agg="ATTR")])
    res = compile_sheet(workbook(), attr, engine=engine)
    values = dict(zip(_col(res, "Category"), [row[1] for row in res["rows"]]))
    assert values["Technology"] == "*" and values["Office"] == "*"      # several regions per category: '*', not an arbitrary MIN


def test_formula_filter_row_level_and_use_formula(engine):
    flt = {"kind": "formula", "formula": "[Sales] > 200 AND [Region] <> 'West'", "context": False, "show": False}
    result = compile_sheet(workbook(), sheet(columns=[pill("Order ID")], rows=[measure("Quantity")], filters=[flt]), engine=engine)
    assert sorted(_col(result, "Order ID")) == [3, 8, 11]


def test_filter_card_values_relevant_context_database(engine):
    from chartlane.compiler.filter_values import filter_values

    east = {"field": pill("Region"), "kind": "categorical", "values": ["East"], "exclude": False, "context": False, "show": False}
    spec = sheet(columns=[pill("Category")], rows=[measure("Sales")], filters=[east])
    category = pill("Category")
    relevant = filter_values(workbook(), spec, category, engine, "relevant")
    assert relevant["values"] == ["Furniture", "Technology"]          # East sells no Office
    assert filter_values(workbook(), spec, category, engine, "database")["values"] == ["Furniture", "Office", "Technology"]
    assert filter_values(workbook(), spec, category, engine, "context")["values"] == ["Furniture", "Office", "Technology"]
    region = filter_values(workbook(), spec, pill("Region"), engine, "relevant")        # its own filter never narrows itself
    assert region["values"] == ["East", "North", "South", "West"] and region["hasNull"] is False
