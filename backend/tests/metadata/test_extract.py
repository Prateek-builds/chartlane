# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.metadata.extract import analyze_workbook, formula_refs, tables_of_relation
from tests.metadata.conftest import custom_sql_wb, orders_wb


def test_formula_refs_skip_strings_comments_and_params():
    assert formula_refs("SUM([Profit]) / SUM([Sales])  // [Ignored]") == ["Profit", "Sales"]
    assert formula_refs("'[Region]' + [Region] + [Parameters].[Top N]") == ["Region"]
    assert formula_refs("/* [x] */ [A] + [B] + [A]") == ["A", "B"]
    assert formula_refs("SUM([Sales]) / SUM({FIXED [Region] : SUM([Sales])})") == ["Sales", "Region"]
    assert formula_refs("IF [Parameters].[P] > 1 THEN 1 END") == []
    assert formula_refs("") == []


def test_tables_of_relation():
    assert tables_of_relation({"type": "table", "table": "[SALES].[ORDERS]"}) == ["SALES.ORDERS"]
    assert tables_of_relation({"type": "table", "table": '"sales"."orders"'}) == ["sales.orders"]
    assert tables_of_relation({"type": "table", "table": "orders"}) == ["orders"]
    t = tables_of_relation(custom_sql_wb()["datasources"][0]["relation"])
    assert sorted(x.lower() for x in t) == ["sales.customers", "sales.orders"]
    assert tables_of_relation({"type": "custom_sql", "sql": "this is not ((( sql"}) == []
    join = {"type": "join", "join": {"type": "inner", "left": {"type": "table", "table": "[S].[A]"}, "right": {"type": "table", "table": "[S].[B]"}, "on": []}}
    assert sorted(tables_of_relation(join)) == ["S.A", "S.B"]
    assert tables_of_relation(None) == []


def test_analyze_workbook_structure():
    m = analyze_workbook(orders_wb(), 1, "Orders").to_dict()
    ds = m["datasources"][0]
    assert ds["id"] == "ds_orders" and ds["tables"] == ["SALES.ORDERS"] and ds["connectionKind"] == "exasol"
    assert {f["name"] for f in ds["fields"]} == {"Region", "Sales", "Profit", "Order Date"}
    calcs = {c["name"]: c for c in m["calcs"]}
    assert calcs["Profit Ratio"]["refs"] == ["Profit", "Sales"] and calcs["Profit Ratio"]["datasource"] == "ds_orders"
    assert calcs["Label"]["refs"] == ["Region"] and calcs["Label"]["parameters"] == ["Top N"]
    sheets = {s["name"]: s for s in m["sheets"]}
    assert sheets["By Region"]["fieldsUsed"]["Region"] == ["rows", "color"] or set(sheets["By Region"]["fieldsUsed"]["Region"]) == {"rows", "color"}
    assert sheets["By Region"]["fieldsUsed"]["Profit Ratio"] == ["columns"]
    assert "filter" in sheets["By Region"]["fieldsUsed"]["Order Date"] and "label" in sheets["By Region"]["fieldsUsed"]["Sales"]
    assert sheets["Trend"]["datasource"] == "ds_orders"
    assert m["dashboards"] == [{"name": "Overview", "sheets": ["By Region", "Trend"]}]
    assert m["workbook"] == {"id": 1, "name": "Orders"}


def test_analyze_tolerates_missing_parts():
    m = analyze_workbook({"name": "Empty"}, 5, "Empty").to_dict()
    assert m["datasources"] == [] and m["sheets"] == [] and m["dashboards"] == [] and m["calcs"] == []
    m = analyze_workbook({"datasources": [{"id": "x"}], "sheets": {"S": {}}}, 6, "Odd").to_dict()
    assert m["datasources"][0]["tables"] == [] and m["sheets"][0]["fieldsUsed"] == {}
