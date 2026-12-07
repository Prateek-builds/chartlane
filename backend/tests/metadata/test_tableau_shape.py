# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Queries in the shape of Tableau's public Metadata API (M18 final-7)."""
import pytest

from tests.metadata.conftest import custom_sql_wb, orders_wb, published_wb
from tests.server.conftest import api, db  # noqa: F401


def gql(c, query, variables=None):
    r = c.post("/api/metadata/graphql", json={"query": query, "variables": variables or {}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "errors" not in body, body["errors"]
    return body["data"]


@pytest.fixture
def source_site(api):
    pid = api.project("Sales")
    c = api.as_("admin")
    shared = {"kind": "exasol", "connection": {"schema": "SALES", "host": "h"}, "table": "SALES.ORDERS", "mode": "live"}
    did = c.post("/api/server/datasources/publish", json={"name": "Shared Sales", "projectId": pid, "content": shared, "connectionType": "exasol", "tags": ["gold"]}).json()["id"]
    wbs = {}
    cons = published_wb()
    cons["datasources"][0]["published"] = {"id": did, "name": "Shared Sales"}
    for key, content in (("orders", orders_wb()), ("cust", custom_sql_wb()), ("cons", cons)):
        r = c.post("/api/server/workbooks/publish", json={"name": content["name"], "projectId": pid, "content": content, "tags": ["finance"] if key == "orders" else []})
        assert r.status_code == 201, r.text
        wbs[key] = r.json()["id"]
    return {"c": c, "ds": did, "wb": wbs, "pid": pid}


def test_workbooks_with_project_owner_views_upstream_datasources(source_site):
    d = gql(source_site["c"], "{ workbooks { name projectName projectLuid luid owner { username name luid } views { name luid path } upstreamDatasources { name luid projectName hasExtracts } createdAt updatedAt tags { name } } }")
    wbs = {w["name"]: w for w in d["workbooks"]}
    assert set(wbs) == {"Orders", "Customers", "Consumer"}
    o = wbs["Orders"]
    assert o["projectName"] == "Sales" and o["projectLuid"] == str(source_site["pid"]) and o["luid"] == str(source_site["wb"]["orders"])
    assert o["owner"]["username"] == "admin" and o["owner"]["luid"]
    assert {v["name"] for v in o["views"]} == {"By Region", "Trend", "Overview"} and all(v["luid"] and v["path"] for v in o["views"])
    assert o["upstreamDatasources"] == [] and [t["name"] for t in o["tags"]] == ["finance"]
    assert o["createdAt"] and o["updatedAt"]
    c = wbs["Consumer"]
    assert [x["name"] for x in c["upstreamDatasources"]] == ["Shared Sales"] and c["upstreamDatasources"][0]["luid"] == str(source_site["ds"])
    assert c["upstreamDatasources"][0]["projectName"] == "Sales" and c["upstreamDatasources"][0]["hasExtracts"] is False


def test_workbook_by_luid_and_old_string_filter_still_works(source_site):
    luid = str(source_site["wb"]["orders"])
    d = gql(source_site["c"], 'query($l: String) { workbooks(filter: {luid: $l}) { name luid } }'.replace("$l: String", "$l: String"), {"l": luid}) if False else gql(source_site["c"], '{ workbooks(filter: {luid: "%s"}) { name luid } }' % luid)
    assert d["workbooks"] == [{"name": "Orders", "luid": luid}]
    assert [w["name"] for w in gql(source_site["c"], '{ workbooks(filter: {name: "Customers"}) { name } }')["workbooks"]] == ["Customers"]
    assert [w["name"] for w in gql(source_site["c"], '{ workbooks(filter: {projectName: "Sales"}) { name } }')["workbooks"]] != []
    assert [w["name"] for w in gql(source_site["c"], '{ workbooks(filter: "cust") { name } }')["workbooks"]] == ["Customers"]   # ChartLane's original string filter
    assert gql(source_site["c"], '{ workbooks(filter: {luid: "999999"}) { name } }')["workbooks"] == []


def test_workbooks_connection_paging(source_site):
    q = "query($after: String) { workbooksConnection(first: 2, after: $after) { nodes { name } pageInfo { hasNextPage endCursor } totalCount edges { cursor node { name } } } }"
    p1 = gql(source_site["c"], q)["workbooksConnection"]
    assert p1["totalCount"] == 3 and len(p1["nodes"]) == 2 and p1["pageInfo"]["hasNextPage"] is True and p1["pageInfo"]["endCursor"]
    assert [e["node"]["name"] for e in p1["edges"]] == [n["name"] for n in p1["nodes"]] and all(e["cursor"] for e in p1["edges"])
    p2 = gql(source_site["c"], q, {"after": p1["pageInfo"]["endCursor"]})["workbooksConnection"]
    assert len(p2["nodes"]) == 1 and p2["pageInfo"]["hasNextPage"] is False
    assert {n["name"] for n in p1["nodes"]} | {n["name"] for n in p2["nodes"]} == {"Orders", "Customers", "Consumer"}
    f = gql(source_site["c"], '{ workbooksConnection(filter: {nameWithin: ["Orders", "Consumer"]}) { nodes { name } totalCount } }')["workbooksConnection"]
    assert f["totalCount"] == 2 and {n["name"] for n in f["nodes"]} == {"Orders", "Consumer"}


def test_published_datasources_connection(source_site):
    d = gql(source_site["c"], "{ publishedDatasourcesConnection(first: 5) { nodes { name luid projectName owner { username } hasExtracts isCertified upstreamTables { name schema } downstreamWorkbooks { name luid } fields { name } } pageInfo { hasNextPage endCursor } totalCount } }")["publishedDatasourcesConnection"]
    assert d["totalCount"] == 1 and d["pageInfo"]["hasNextPage"] is False
    n = d["nodes"][0]
    assert n["name"] == "Shared Sales" and n["luid"] == str(source_site["ds"]) and n["projectName"] == "Sales" and n["owner"]["username"] == "admin"
    assert n["hasExtracts"] is False and n["isCertified"] is False
    assert [t["name"] for t in n["upstreamTables"]] == ["SALES.ORDERS"] and n["upstreamTables"][0]["schema"] == "SALES"
    assert [w["name"] for w in n["downstreamWorkbooks"]] == ["Consumer"] and n["downstreamWorkbooks"][0]["luid"] == str(source_site["wb"]["cons"])
    byname = gql(source_site["c"], '{ publishedDatasourcesConnection(filter: {name: "Shared Sales"}) { totalCount } }')["publishedDatasourcesConnection"]
    assert byname["totalCount"] == 1
    none = gql(source_site["c"], '{ publishedDatasourcesConnection(filter: {name: "Nope"}) { nodes { name } totalCount } }')["publishedDatasourcesConnection"]
    assert none == {"nodes": [], "totalCount": 0}


def test_database_tables_connection(source_site):
    d = gql(source_site["c"], '{ databaseTablesConnection(filter: {name: "ORDERS"}) { nodes { name schema fullName connectionType downstreamWorkbooks { name } } totalCount } }')["databaseTablesConnection"]
    assert d["totalCount"] >= 1
    names = {n["fullName"] for n in d["nodes"]}
    assert "SALES.ORDERS" in names
    wbs = {w["name"] for n in d["nodes"] for w in n["downstreamWorkbooks"]}
    assert {"Orders", "Customers", "Consumer"} <= wbs
    assert all(n["connectionType"] for n in d["nodes"] if n["fullName"] == "SALES.ORDERS")
    allt = gql(source_site["c"], "{ databaseTablesConnection { nodes { name } totalCount } }")["databaseTablesConnection"]
    assert allt["totalCount"] >= 2


def test_fields_connection_with_calculated_fields(source_site):
    d = gql(source_site["c"], '{ fieldsConnection(filter: {name: "Profit Ratio"}) { nodes { name isCalculated formula datatype } totalCount } }')["fieldsConnection"]
    assert d["totalCount"] == 1
    n = d["nodes"][0]
    assert n["name"] == "Profit Ratio" and n["isCalculated"] is True and n["formula"].startswith("SUM([Profit])")
    f = gql(source_site["c"], '{ fieldsConnection(filter: {name: "Sales"}) { nodes { name isCalculated } } }')["fieldsConnection"]["nodes"]
    assert f and all(x["isCalculated"] is False for x in f)
    assert gql(source_site["c"], '{ fieldsConnection(first: 1) { nodes { name } pageInfo { hasNextPage } } }')["fieldsConnection"]["pageInfo"]["hasNextPage"] is True


def test_permissions_and_existing_fields_unchanged(api, source_site):
    api.grant("projects", source_site["pid"], ("user", api.uid["erin"], ["Read"]))
    api.grant("workbooks", source_site["wb"]["orders"], ("user", api.uid["erin"], ["Read"]))
    erin = api.as_("erin")
    d = gql(erin, "{ workbooksConnection { nodes { name } totalCount } publishedDatasourcesConnection { totalCount } }")
    assert [n["name"] for n in d["workbooksConnection"]["nodes"]] == ["Orders"] and d["workbooksConnection"]["totalCount"] == 1
    old = gql(source_site["c"], "{ workbooks { name sheets { name } dashboards { name } datasources { name } upstreamTables { name } } tables(name: \"orders\") { name } calculatedFields { name } search(q: \"ratio\") { type name } }")
    assert {s["name"] for s in old["workbooks"][0]["sheets"]} and old["calculatedFields"] and old["search"]
