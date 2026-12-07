# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M13g #3: field renames between data editions (State -> State/Province) and an unknown-field report."""
import copy

from chartlane.importer.convert import import_bytes
from chartlane.importer.fieldmap import apply_field_map, unknown_fields
from .conftest import corpus_bytes

M = {"status": "state_code", "amount": "revenue"}


def wb():
    return import_bytes(corpus_bytes("mysql_orders.twb"), "m.twb")["workbook"]


def test_apply_field_map_renames_pills_filters_sorts_formats_and_formulas():
    w = import_bytes(corpus_bytes("retail_exasol.twb"), "s.twb")["workbook"]
    out = apply_field_map(copy.deepcopy(w), {"Region": "Territory", "Sales": "Revenue"})
    s = out["sheets"]["Sales by Category"]
    assert s["columns"][0]["field"] == "Revenue" and s["format"].keys() == {"Revenue"}
    assert s["filters"][0]["field"]["field"] == "Territory" and s["sort"][0]["pill"]["field"] == "Revenue"
    calcs = {c["name"]: c["formula"] for c in out["calcs"]}
    assert calcs["Region Share"] == "SUM([Revenue]) / AVG({FIXED [Territory] : SUM([Revenue])})"
    assert calcs["Profit Band"].count("'High [Calculation_1001]'") == 1                  # strings are not touched
    assert "Territory" in out["datasources"][0]["fields"] and "Region" not in out["datasources"][0]["fields"]
    assert out["datasources"][0]["groups"][0]["field"] == "Territory" and out["datasources"][0]["hierarchies"][0]["levels"][0] == "Category"
    z = {x["id"]: x for x in out["dashboards"]["Overview"]["zones"]}
    assert z["11"]["field"] == "Territory"


def test_unmapped_names_and_empty_map_change_nothing():
    w = wb()
    assert apply_field_map(copy.deepcopy(w), {}) == w
    assert apply_field_map(copy.deepcopy(w), {"nothing": "else"}) == w


def test_unknown_fields_lists_each_missing_field_with_the_closest_column():
    w = import_bytes(corpus_bytes("retail_exasol.twb"), "s.twb")["workbook"]
    cols = ["Order ID", "Region", "Category", "Sub-Category", "Segment", "Customer Name", "Order Date", "Sales", "Profit", "Quantity",
            "State/Province"]
    assert unknown_fields(w, cols) == []
    w["sheets"]["Monthly Trend"]["filters"].append({"field": {"field": "State", "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None},
                                                    "kind": "categorical", "context": False, "values": ["TX"], "exclude": False, "show": False})
    out = unknown_fields(w, cols)
    assert [(e["kind"], e["status"], e["code"]) for e in out] == [("worksheet", "amber", "unknown_field")]
    assert out[0]["name"] == "Monthly Trend" and "State" in out[0]["message"] and "State/Province" in out[0]["message"] and "fieldMap" in out[0]["message"]


def test_unknown_fields_ignores_calcs_parameters_sets_and_special_fields():
    w = import_bytes(corpus_bytes("retail_exasol.twb"), "s.twb")["workbook"]
    cols = list(w["datasources"][0]["fields"])
    assert unknown_fields(w, cols) == []                                              # calcs, groups, bins, sets, :Measure Names are known
    assert unknown_fields(w, ["only"]) and all(e["code"] == "unknown_field" for e in unknown_fields(w, ["only"]))
