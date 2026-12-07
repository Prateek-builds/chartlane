# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.shelves import decode_instance, parse_shelf

D = "federated.0r8n4e1"


def ref(inst, ds=D):
    return {"ds": ds, "instance": inst}


def test_single_and_empty():
    assert parse_shelf("") == [] and parse_shelf("   ") == []
    assert parse_shelf("[ds].[none:Region:nk]") == [ref("none:Region:nk", "ds")]


def test_nesting_and_concatenation_flatten_in_order():
    s = "([%s].[none:Category:nk] * [%s].[none:Sub-Category:nk])" % (D, D)
    assert parse_shelf(s) == [ref("none:Category:nk"), ref("none:Sub-Category:nk")]
    s2 = "(([a].[x] + [a].[y]) / [a].[z])"
    assert [r["instance"] for r in parse_shelf(s2)] == ["x", "y", "z"]


def test_measure_names_and_values():
    assert parse_shelf("[%s].[:Measure Names]" % D) == [ref(":Measure Names")]
    assert parse_shelf("[%s].[Multiple Values]" % D) == [ref(":Measure Values")]


def test_names_with_spaces_parens_colons():
    assert parse_shelf("[ds].[none:Region (group):nk]") == [ref("none:Region (group):nk", "ds")]
    assert parse_shelf("[Parameters].[Parameter 1]") == [ref("Parameter 1", "Parameters")]


def test_decode_instance_aggregations_and_dates():
    assert decode_instance("sum:Sales:qk") == {"derivation": "Sum", "column": "Sales", "type": "quantitative"}
    assert decode_instance("none:Region:nk") == {"derivation": "None", "column": "Region", "type": "nominal"}
    assert decode_instance("yr:Order Date:ok") == {"derivation": "Year", "column": "Order Date", "type": "ordinal"}
    assert decode_instance("tmn:Order Date:qk")["derivation"] == "Month-Trunc"
    assert decode_instance("usr:Calculation_1:qk")["derivation"] == "User"
    assert decode_instance("ctd:Customer:qk")["derivation"] == "CountD"
    assert decode_instance("none:Region (group):nk")["column"] == "Region (group)"
    assert decode_instance("none:a:b:nk")["column"] == "a:b"


def test_decode_instance_quick_table_calc_prefix():
    assert decode_instance("pcto:sum:Sales:qk") == {"derivation": "Sum", "column": "Sales", "type": "quantitative",
                                                    "quick": "PctTotal"}
    assert decode_instance("cum:sum:Sales:qk")["quick"] == "CumTotal"


def test_decode_instance_unknown_is_none():
    assert decode_instance("zzz:Sales:qk") is None
    assert decode_instance("garbage") is None
