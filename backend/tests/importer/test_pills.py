# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from lxml import etree

from chartlane.importer.convert import build_context
from chartlane.importer.pills import collect_instances, make_pill
from .conftest import codes, corpus_root, new_report, sheet_el

D = "federated.0r8n4e1"


def setup(sheet, file="retail_exasol.twb"):
    root = corpus_root(file)
    return build_context(root), collect_instances(sheet_el(root, sheet)), new_report(file)


def pill(sheet, inst, ds=D, file="retail_exasol.twb"):
    ctx, inst_map, rep = setup(sheet, file)
    return make_pill({"ds": ds, "instance": inst}, ctx, inst_map, rep, sheet), rep


def P(field, agg="NONE", discrete=True, date=None, tc=None):
    return {"field": field, "agg": agg, "discrete": discrete, "date": date, "tableCalc": tc, "alias": None}


def test_dimension_measure_and_dates():
    assert pill("Sales by Category", "none:Category:nk")[0] == P("Category")
    assert pill("Sales by Category", "sum:Sales:qk")[0] == P("Sales", "SUM", False)
    assert pill("Monthly Trend", "tmn:Order Date:qk")[0] == P("Order Date", "NONE", False, {"part": "month", "mode": "trunc"})
    assert pill("Dual Axis", "yr:Order Date:ok")[0] == P("Order Date", "NONE", True, {"part": "year", "mode": "part"})


def test_count_countd_and_set_instances():
    assert pill("Groups and Bins", "cnt:Order ID:qk")[0] == P("Order ID", "COUNT", False)
    assert pill("Groups and Bins", "ctd:Customer Name:qk")[0] == P("Customer Name", "COUNTD", False)
    assert pill("Groups and Bins", "io:Key Regions:nk")[0]["field"] == "Key Regions"


def test_calc_pills_use_the_caption():
    p, _ = pill("Crosstab", "usr:Calculation_1001:qk")
    assert p == P("Profit Ratio", "NONE", False)
    assert pill("Groups and Bins", "none:Region (group):nk")[0]["field"] == "Region (group)"


def test_measure_names_and_values():
    assert pill("Crosstab", ":Measure Names")[0] == P(":Measure Names", "NONE", True)
    assert pill("Crosstab", ":Measure Values")[0] == P(":Measure Values", "NONE", False)


def test_quick_table_calc_and_formula_table_calc_addressing():
    p, _ = pill("Top Customers", "pcto:sum:Sales:qk")
    assert p == P("Sales", "SUM", False, None, {"type": "percent_of_total", "agg": "SUM", "computeUsing": "table_down"})
    p, _ = pill("Running Total", "cum:sum:Sales:qk")
    assert p["tableCalc"] == {"type": "running_total", "agg": "SUM", "computeUsing": "table_across"}
    p, _ = pill("Running Total", "usr:Calculation_1006:qk")
    assert p == P("Running Sales", "NONE", False, None, {"computeUsing": "fields", "fields": ["Order Date"]})


def test_ordering_types_map_to_compute_using():
    for inst, want in (("usr:Calculation_2002:qk", "table_across"), ("usr:Calculation_2003:qk", "pane_down")):
        p, _ = pill("Revenue by Product", inst, "federated.1t9x3k", "trino_customsql.twb")
        assert p["tableCalc"] == {"computeUsing": want}
    p, _ = pill("Revenue by Product", "usr:Calculation_2001:qk", "federated.1t9x3k", "trino_customsql.twb")
    assert p["tableCalc"] == {"computeUsing": "fields", "fields": ["order_date"]}


def test_other_aggregation_passes_through_as_amber():
    p, rep = pill("Revenue by Product", "std:revenue:qk", "federated.1t9x3k", "trino_customsql.twb")
    assert p["agg"] == "STDEV" and "agg_passthrough" in codes(rep, "amber")


def test_unknown_derivation_is_red_and_none():
    root = etree.fromstring(
        "<worksheet name='W'><table><view><datasource-dependencies datasource='d'>"
        "<column-instance column='[X]' derivation='Wobble' name='[wob:X:nk]' type='nominal'/>"
        "</datasource-dependencies></view></table></worksheet>")
    rep = new_report()
    ctx = {"field_names": {"d": {"X": "X"}}, "params": {}, "ds_ids": {"d": "ds_d"}}
    assert make_pill({"ds": "d", "instance": "wob:X:nk"}, ctx, collect_instances(root), rep, "W") is None
    assert "unknown_derivation" in codes(rep, "red")
