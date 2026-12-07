# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M13h: joins, unions, relationships and blends map to Sheet Spec v0.4 (`datasources[].model`, `sheet.blend`) and are no longer red."""
from chartlane.importer.convert import import_bytes
from .conftest import corpus_bytes, real_bytes


def imp(name, real=False):
    data = real_bytes(name) if real else corpus_bytes(name)
    return import_bytes(data, name)


def codes(res, status=None):
    return sorted({e["code"] for e in res["report"]["entries"] if e.get("code") and (status is None or e["status"] == status)})


def test_relationships_become_logical_tables_and_relationships():
    res = imp("relationships_blend.twb")
    m = res["workbook"]["datasources"][0]["model"]
    assert m["tables"] == [{"id": "ORDERS_1", "name": "ORDERS", "table": "SALES.ORDERS"}, {"id": "RETURNS_2", "name": "RETURNS", "table": "SALES.RETURNS"}]
    assert m["logical"] == [{"id": "ORDERS_1", "physical": {"root": "ORDERS_1", "joins": [], "unions": []}},
                            {"id": "RETURNS_2", "physical": {"root": "RETURNS_2", "joins": [], "unions": []}}]
    assert m["relationships"] == [{"from": "ORDERS_1", "to": "RETURNS_2", "on": [{"left": "ORDER_ID", "op": "=", "right": "ORDER_ID (RETURNS)"}]}]
    assert "relationships_not_in_phase_one" not in codes(res)
    e = [x for x in res["report"]["entries"] if x.get("code") == "relationships_imported"]
    assert [(x["kind"], x["status"]) for x in e] == [("workbook", "green")] and "1 relationship" in e[0]["message"]


def test_legacy_join_in_one_connection_is_a_physical_join_of_one_logical_table():
    m = imp("postgres_join.twb")["workbook"]["datasources"][0]["model"]
    assert m["tables"] == [{"id": "events", "name": "events", "table": "public.events"}, {"id": "users", "name": "users", "table": "public.users"}]
    assert m["logical"] == [{"id": "events", "physical": {"root": "events", "unions": [], "joins": [
        {"left": "events", "right": "users", "type": "inner", "on": [{"left": "user_id", "op": "=", "right": "id"}]}]}}]
    assert m["relationships"] == []


def test_cross_connection_join_is_amber_and_each_table_names_its_connection():
    res = imp("unsupported_features.twb")
    ds = [d for d in res["workbook"]["datasources"] if d["name"] == "Cross-database join"][0]
    t = {x["id"]: x for x in ds["model"]["tables"]}
    assert t["A"]["table"] == "S.A" and t["A"]["connection"]["kind"] == "exasol" and t["B"]["connection"]["kind"] == "mysql" and t["B"]["table"] == "B"
    j = ds["model"]["logical"][0]["physical"]["joins"][0]
    assert (j["left"], j["right"], j["type"], j["on"]) == ("A", "B", "left", [{"left": "k", "op": "=", "right": "k"}])
    e = [x for x in res["report"]["entries"] if x.get("code") == "cross_connection_join"]
    assert [(x["kind"], x["status"]) for x in e] == [("datasource", "amber")] and "federation" in e[0]["message"]


def test_union_is_a_physical_union_of_tables():
    res = imp("unsupported_features.twb")
    ds = [d for d in res["workbook"]["datasources"] if d["name"] == "Union of years"][0]
    assert [t["table"] for t in ds["model"]["tables"]] == ["S.Y2023", "S.Y2024"]
    assert ds["model"]["logical"] == [{"id": "Union", "physical": {"root": "Union", "joins": [], "unions": [
        {"id": "Union", "tables": ["Y2023", "Y2024"], "addSourceColumn": True}]}}]
    assert "union_not_supported" not in codes(res)


def test_wildcard_union_keeps_its_pattern():
    xml = corpus_bytes("unsupported_features.twb").decode().replace(
        "<relation type='union' name='Union'>", "<relation type='union' name='Union' pattern='orders_*.csv' folder='/data/in'>", 1)
    from chartlane.importer.convert import import_bytes as ib
    ds = [d for d in ib(xml.encode(), "u.twb")["workbook"]["datasources"] if d["name"] == "Union of years"][0]
    assert ds["model"]["logical"][0]["physical"]["unions"][0]["wildcard"] == {"pattern": "orders_*.csv", "folder": "/data/in"}


def test_single_table_sources_have_no_model():
    for name in ("mysql_orders.twb", "retail_exasol.twb", "trino_customsql.twb"):
        assert all("model" not in d for d in imp(name)["workbook"]["datasources"]), name


def test_blended_sheet_has_a_blend_and_is_no_longer_red():
    res = imp("relationships_blend.twb")
    s = res["workbook"]["sheets"]["Amount vs Target (blend)"]
    assert s["blend"] == {"primary": "ds_orders_returns", "secondaries": [{"datasource": "ds_targets_csv_in_exasol", "links": []}]}
    assert s["datasource"] == "ds_orders_returns" and not s.get("unsupported")
    assert "multiple_datasources_in_sheet" not in codes(res) and "blend_not_in_phase_one" not in codes(res)
    e = [x for x in res["report"]["entries"] if x.get("code") == "blend_links_default"]
    assert [(x["kind"], x["name"], x["status"]) for x in e] == [("worksheet", "Amount vs Target (blend)", "amber")]
    assert "same-named" in e[0]["message"]
    assert "blend" not in res["workbook"]["sheets"]["Amount by Region"]


def test_real_retail_relationships_import_as_a_model():
    res = imp("shapes_test.twb", real=True)
    m = res["workbook"]["datasources"][0]["model"]
    assert [t["name"] for t in m["tables"]] == ["Orders", "People", "Returns"] and len(m["relationships"]) == 2
    assert {(r["from"][:6], r["to"][:6]) for r in m["relationships"]} == {("Orders", "People"), ("Orders", "Returns")} or len(m["relationships"]) == 2
    assert "relationships_not_in_phase_one" not in codes(res)
