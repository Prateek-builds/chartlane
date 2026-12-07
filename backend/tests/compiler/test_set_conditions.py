# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""(every set shows In / Out on a shelf and is a boolean in formulas, like Tableau)
Sets "by condition" (by field, by formula): the test runs at the set's dimension level (FIXED), members are In, the rest Out."""
import pytest

from chartlane.compiler.sheet import compile_sheet

from .test_sheet import field_index, measure, pill, sheet, workbook


def wb(condition, exclude=False):
    w = workbook()
    w["datasources"][0]["sets"] = [{"name": "Big", "field": "Customer", "condition": condition, "exclude": exclude}]
    return w


def by_set(result):
    s, v = field_index(result, "Big"), field_index(result, "Sales")
    return {row[s]: row[v] for row in result["rows"]}


def view(**kw):
    return sheet(columns=[pill("Big")], rows=[measure("Sales")], **kw)


def test_set_by_field(engine):
    # profit per customer: Ann 100, Bob -20, Cy 20, Di 120, Ed -4, Fay 150, Gus 56, Hal NULL; In = profit > 50
    res = compile_sheet(wb({"by": "Profit", "agg": "SUM", "op": ">", "value": 50}), view(), engine=engine)
    assert by_set(res) == {"In": pytest.approx(1610.0), "Out": pytest.approx(600.0)}


def test_set_by_formula_with_two_aggregates(engine):
    res = compile_sheet(wb({"formula": "SUM([Profit]) > 50 AND COUNT([Order ID]) >= 2"}), view(), engine=engine)
    assert by_set(res) == {"In": pytest.approx(710.0), "Out": pytest.approx(1500.0)}      # Ann (2 orders) and Gus


def test_excluded_condition_set_flips_in_and_out(engine):
    res = compile_sheet(wb({"by": "Profit", "agg": "SUM", "op": ">", "value": 50}, exclude=True), view(), engine=engine)
    assert by_set(res) == {"In": pytest.approx(600.0), "Out": pytest.approx(1610.0)}


def test_dimension_filter_does_not_change_set_membership_but_context_does(engine):
    flt = {"kind": "categorical", "field": pill("Category"), "values": ["Furniture"], "exclude": False}
    plain = compile_sheet(wb({"by": "Profit", "agg": "SUM", "op": ">", "value": 50}), view(filters=[flt]), engine=engine)
    assert by_set(plain)["In"] == pytest.approx(100.0)          # Ann stays In (her profit over ALL data is 100): her furniture sales
    ctx = compile_sheet(wb({"by": "Profit", "agg": "SUM", "op": ">", "value": 50}), view(filters=[dict(flt, context=True)]), engine=engine)
    assert "In" not in by_set(ctx)                               # inside the Furniture context nobody exceeds 50


def test_set_in_a_calc_and_other_operators(engine):
    w = wb({"by": "Profit", "agg": "SUM", "op": "<", "value": 0})
    w["calcs"] = [{"datasource": "ds_test_sales", "name": "Losers", "formula": "IF [Big] THEN [Sales] ELSE 0 END"}]
    res = compile_sheet(w, sheet(columns=[pill("Region")], rows=[measure("Losers")]), engine=engine)
    got = {r[field_index(res, "Region")]: r[field_index(res, "Losers")] for r in res["rows"]}
    assert got["East"] == pytest.approx(200.0)                   # Bob (profit -20) is the only East loser with sales
    assert sum(got.values()) == pytest.approx(400.0)             # Bob 200 + Ed 200


def test_bad_condition_is_a_clear_error(engine):
    with pytest.raises(Exception, match="condition"):
        compile_sheet(wb({"nothing": 1}), view(), engine=engine)
    with pytest.raises(Exception, match="operator"):
        compile_sheet(wb({"by": "Profit", "op": "~", "value": 1}), view(), engine=engine)


def test_condition_given_as_a_plain_formula_string_and_top_set_in_a_formula(engine):
    w = wb("SUM([Profit]) > 50")
    assert by_set(compile_sheet(w, view(), engine=engine)) == {"In": pytest.approx(1610.0), "Out": pytest.approx(600.0)}
    w = workbook()
    w["datasources"][0]["sets"] = [{"name": "Top2", "field": "Region", "top": {"n": 2, "by": {"field": "Sales", "agg": "SUM"}, "direction": "top"}}]
    w["calcs"] = [{"datasource": "ds_test_sales", "name": "TopSales", "formula": "IF [Top2] THEN [Sales] ELSE 0 END"}]
    res = compile_sheet(w, sheet(columns=[pill("Region")], rows=[measure("TopSales")]), engine=engine)
    got = {r[field_index(res, "Region")]: r[field_index(res, "TopSales")] for r in res["rows"]}
    assert got["South"] == pytest.approx(700.0) and got["North"] == 0
    assert sum(1 for v in got.values() if v) == 2                # exactly N members, ties broken by the member (East before West)
