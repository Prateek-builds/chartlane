# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.metadata.index import search
from chartlane.metadata.lineage import usage_of_field, usage_of_table


def wb_ids(reports):
    return sorted(r["workbook"]["id"] for r in reports)


def test_table_usage_across_workbooks_and_published(graph):
    assert wb_ids(usage_of_table(graph, "SALES.ORDERS")) == [1, 2, 3]  # 3 via the published data source
    assert wb_ids(usage_of_table(graph, "sales.customers")) == [2]
    assert wb_ids(usage_of_table(graph, "orders")) == [1, 2, 3]          # no schema in the query: schema ignored, case ignored
    assert usage_of_table(graph, "nope") == []


def test_field_usage_includes_calcs_transitively(graph):
    r = {x["workbook"]["id"]: x for x in usage_of_field(graph, "Profit", datasource="ds_orders")}
    assert set(r) == {1}
    assert r[1]["sheets"] == ["By Region"] and r[1]["dashboards"] == ["Overview"]          # via the calc Profit Ratio
    sales = usage_of_field(graph, "Sales")
    assert {x["workbook"]["id"] for x in sales} == {1, 3}
    assert {x["workbook"]["id"] for x in usage_of_field(graph, "name")} == {2}
    assert usage_of_field(graph, "Nonexistent") == []
    assert [x["sheets"] for x in usage_of_field(graph, "Order Date")] == [["By Region", "Trend"]]


def test_up_and_downstream(graph):
    table = [n for n in graph.nodes("table") if n["name"] == "SALES.ORDERS" and ":w1.ds_orders:" in n["id"]][0]
    down = {n["id"] for n in graph.downstream(table["id"])}
    assert "sheet:1:By Region" in down and "dashboard:1:Overview" in down and "workbook:1" in down
    sheet = graph.upstream("sheet:1:By Region")
    kinds = {n["kind"] for n in sheet}
    assert {"calc", "field", "datasource", "table"} <= kinds
    assert [n["id"] for n in graph.downstream("workbook:1")] == []
    assert graph.downstream(table["id"], depth=1) and len(graph.downstream(table["id"], depth=1)) < len(graph.downstream(table["id"]))
    assert graph.node("nope") is None and graph.upstream("nope") == []


def test_cycle_safe():
    from chartlane.metadata.extract import analyze_workbook
    from chartlane.metadata.lineage import build_graph
    wb = {"name": "Loop", "datasources": [{"id": "d", "fields": [{"name": "A"}], "relation": {"type": "table", "table": "T"}}],
          "calcs": [{"datasource": "d", "name": "X", "formula": "[Y]"}, {"datasource": "d", "name": "Y", "formula": "[X]"}],
          "sheets": {"S": {"datasource": "d", "columns": [{"field": "X"}], "rows": [], "marks": {}}}, "dashboards": {}}
    g = build_graph([analyze_workbook(wb, 7, "Loop")], [])
    assert g.upstream("sheet:7:S")


def test_search_ranking_and_types(graph):
    hits = search(graph, "sales")
    names = [(h["type"], h["name"]) for h in hits]
    assert names[0][1].lower() in ("sales", "sales.orders") or hits[0]["name"].lower() == "sales"
    assert ("table", "SALES.ORDERS") in names and ("field", "Sales") in names and ("datasource", "Shared Sales") in names
    only = search(graph, "sales", types=["field"])
    assert {h["type"] for h in only} == {"field"} and all("sales" in h["name"].lower() for h in only)
    calc = search(graph, "ratio")
    assert calc[0]["type"] == "calc" and calc[0]["name"] == "Profit Ratio" and calc[0]["usedBy"] == 1
    assert search(graph, "zzzzz") == [] and search(graph, "") == []
    assert len(search(graph, "s", limit=2)) == 2
    t = [h for h in search(graph, "customers", types=["table"])][0]
    assert t["usedBy"] == 1 and t["id"].startswith("table:")
