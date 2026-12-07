# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.importer.convert import build_context
from chartlane.importer.fields import parse_fields
from .conftest import codes, corpus_root, ds_el, new_report

DS = "federated.0r8n4e1"


def run(file="retail_exasol.twb", internal=DS, ds_id="ds_orders_sales"):
    root = corpus_root(file)
    rep = new_report(file)
    return parse_fields(ds_el(root, internal), rep, ds_id, build_context(root)), rep


def by_name(items):
    return {i["name"]: i for i in items}


def test_physical_fields_are_a_dict_in_sheet_spec_v02_shape():
    out, _ = run()
    f = out["fields"]
    assert list(f) == ["Order ID", "Region", "Category", "Sub-Category", "Segment", "Customer Name", "Order Date",
                       "Sales", "Profit", "Quantity"]
    assert f["Region"] == {"caption": "Region", "role": "dimension", "type": "string", "hidden": False, "remote": "Region",
                           "aliases": {"E": "East", "W": "West"}}
    assert f["Customer Name"]["caption"] == "Customer" and f["Customer Name"]["remote"] == "Customer Name"
    assert f["Sales"]["format"] == {"tableau": 'c"$"#,##0.00', "number": "currency", "decimals": 2}
    assert f["Sales"]["role"] == "measure" and f["Sales"]["type"] == "real" and f["Sales"]["aliases"] == {}
    assert f["Profit"]["format"]["negative"] == "parens"
    assert f["Quantity"]["hidden"] is True and f["Sales"]["hidden"] is False
    assert f["Order Date"]["type"] == "date" and "geo" not in f["Region"] and "format" not in f["Region"]


def test_calcs_keep_formula_text_and_rename_only_references():
    out, _ = run()
    c = by_name(out["calcs"])
    assert c["Profit Ratio"] == {"datasource": "ds_orders_sales", "name": "Profit Ratio", "internalName": "Calculation_1001",
                                 "formula": "SUM([Profit])/SUM([Sales])", "datatype": "real", "role": "measure",
                                 "type": "quantitative", "hidden": False,
                                 "format": {"tableau": "p0.0%", "number": "percent", "decimals": 1}}
    assert c["Region Share"]["formula"] == "SUM([Sales]) / AVG({FIXED [Region] : SUM([Sales])})"
    assert c["Average Order Value"]["formula"] == "{INCLUDE [Order ID] : SUM([Sales])}"
    assert c["Category Total Profit"]["formula"] == "{EXCLUDE [Sub-Category] : SUM([Profit])}"
    assert c["Selected Metric"]["formula"] == \
        "IF [Parameters].[Metric] = 'Sales' THEN SUM([Sales]) ELSE SUM([Profit]) END"
    assert c["Running Sales"]["formula"] == "RUNNING_SUM(SUM([Sales]))"
    assert c["Profit Band"]["formula"] == \
        "IF [Profit Ratio] > 0.1 THEN 'High [Calculation_1001]' ELSEIF [Profit Ratio] > 0 THEN 'OK' ELSE 'Low' END"
    assert c["Order Age"]["formula"] == \
        "// age of the order, not [Calculation_1001]\nDATEDIFF('day', [Order Date], TODAY())"
    assert c["Is Analyst"]["formula"] == "ISMEMBEROF('Analysts') OR USERNAME() = [Customer Name]"
    assert c["After Start"]["formula"] == "[Order Date] >= [Parameters].[Start Date]"
    assert len(out["calcs"]) == 10 and "format" not in c["Region Share"]


def test_groups_bins_sets_are_fields_on_the_datasource_and_green():
    out, rep = run()
    assert out["groups"] == [{"name": "Region (group)", "field": "Region",
                              "members": {"Coast": ["East", "West"], "Inland": ["North"]}, "includeOther": False}]
    assert out["bins"] == [{"name": "Sales (bin)", "field": "Sales", "size": 100, "sizeParam": None}]
    assert out["sets"] == [{"name": "Key Regions", "field": "Region", "members": ["East", "South"], "exclude": False}]
    assert not codes(rep, "amber") or codes(rep, "amber") == ["folders_not_mapped"]
    kinds = {(e["kind"], e["name"]) for e in rep.entries}
    assert {("group", "Orders (SALES)/Region (group)"), ("bin", "Orders (SALES)/Sales (bin)"),
            ("set", "Orders (SALES)/Key Regions"), ("calc", "Orders (SALES)/Profit Ratio")} <= kinds


def test_every_calc_has_a_report_entry_hierarchy_and_folder():
    out, rep = run()
    assert out["hierarchies"] == [{"name": "Product", "levels": ["Category", "Sub-Category"]}]
    assert {e["name"] for e in rep.entries if e["kind"] == "calc"} == {"Orders (SALES)/" + c["name"] for c in out["calcs"]}
    kinds = {(e["kind"], e["name"]) for e in rep.entries}
    assert ("hierarchy", "Orders (SALES)/Product") in kinds and ("folder", "Orders (SALES)/Money") in kinds
    assert "folders_not_mapped" in codes(rep, "amber", "folder")


def test_tds_fields_and_calc():
    out, _ = run("shared_source.tds", "federated.4d4d4d", "ds_shared_source")
    assert list(out["fields"]) == ["region", "amount", "order_date"]
    assert out["fields"]["region"]["caption"] == "Region"
    assert out["calcs"][0]["name"] == "Amount per Order" and out["calcs"][0]["formula"] == "SUM([amount]) / COUNT([region])"
    assert out["groups"] == out["bins"] == out["sets"] == []


def test_geo_semantic_role():
    out, _ = run("unsupported_features.twb", "sqlserver.0a0a0a", "ds_warehouse_sql_server")
    assert out["fields"]["city"]["geo"] == "city"
