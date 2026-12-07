# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

from tests.metadata.conftest import custom_sql_wb, orders_wb, published_wb
from tests.rest.conftest import rest, source_site  # noqa: F401
from tests.server.conftest import api, db  # noqa: F401


def publish(api, pid, content, user="admin", **kw):
    r = api.as_(user).post("/api/server/workbooks/publish", json={"name": content["name"], "projectId": pid, "content": content})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def setup(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("user", api.uid["erin"], ["Read"]))
    ids = {"orders": publish(api, pid, orders_wb()), "cust": publish(api, pid, custom_sql_wb())}
    api.grant("workbooks", ids["orders"], ("user", api.uid["erin"], ["Read"]))
    api.grant("workbooks", ids["cust"], ("user", api.uid["erin"], ["Read"], "deny"))
    return ids


def test_catalog_search_usage_lineage(api):
    ids = setup(api)
    c = api.as_("admin")
    r = c.get("/api/catalog/search", params={"q": "profit"}).json()["results"]
    assert {h["type"] for h in r} >= {"field", "calc"}
    t = c.get("/api/catalog/usage", params={"table": "sales.orders"}).json()["reports"]
    assert sorted(x["workbook"]["id"] for x in t) == sorted([ids["orders"], ids["cust"]])
    f = c.get("/api/catalog/usage", params={"field": "Profit"}).json()["reports"]
    assert [x["workbook"]["id"] for x in f] == [ids["orders"]]
    lin = c.get("/api/catalog/lineage", params={"node": "sheet:%s:By Region" % ids["orders"], "direction": "upstream"}).json()
    assert lin["node"]["id"].startswith("sheet:") and any(n["kind"] == "table" for n in lin["nodes"]) and lin["edges"]
    assert c.get("/api/catalog/usage").status_code == 400


def test_catalog_respects_permissions(api):
    ids = setup(api)
    erin = api.as_("erin")
    t = erin.get("/api/catalog/usage", params={"table": "sales.orders"}).json()["reports"]
    assert [x["workbook"]["id"] for x in t] == [ids["orders"]]           # Customers workbook is hidden from erin
    assert erin.get("/api/catalog/search", params={"q": "customers"}).json()["results"] == []
    assert api.anon().get("/api/catalog/search", params={"q": "x"}).status_code == 401


def gql(client, query, variables=None, headers=None):
    return client.post("/api/metadata/graphql", json={"query": query, "variables": variables or {}}, headers=headers or {})


def test_graphql_workbooks_fields_lineage(api):
    ids = setup(api)
    c = api.as_("admin")
    r = gql(c, "{ workbooks { id name sheets { name fieldsUsed { name roles } } dashboards { name sheets { name } } } }")
    assert r.status_code == 200 and "errors" not in r.json(), r.text
    wbs = {w["name"]: w for w in r.json()["data"]["workbooks"]}
    assert set(wbs) == {"Orders", "Customers"}
    assert {s["name"] for s in wbs["Orders"]["sheets"]} == {"By Region", "Trend"}
    assert [d["name"] for d in wbs["Orders"]["dashboards"]] == ["Overview"]
    q = '{ calculatedFields { name formula references upstreamFields { name } downstreamSheets { name } datasource { name } } }'
    calcs = {x["name"]: x for x in gql(c, q).json()["data"]["calculatedFields"]}
    assert calcs["Profit Ratio"]["formula"].startswith("SUM([Profit])") and calcs["Profit Ratio"]["references"] == ["Profit", "Sales"]
    assert {f["name"] for f in calcs["Profit Ratio"]["upstreamFields"]} == {"Profit", "Sales"}
    assert [s["name"] for s in calcs["Profit Ratio"]["downstreamSheets"]] == ["By Region"]
    t = gql(c, '{ tables(name: "orders") { name schema downstreamWorkbooks { id name } } }').json()["data"]["tables"]
    assert {w["name"] for x in t for w in x["downstreamWorkbooks"]} == {"Orders", "Customers"}
    lin = gql(c, 'query($id: ID!) { lineage(id: $id, direction: DOWNSTREAM) { id kind name } }', {"id": [n for n in [x["id"] for x in gql(c, '{ tables { id } }').json()["data"]["tables"]] if ".ds_orders:" in n][0]}).json()
    assert "errors" not in lin and any(n["kind"] == "sheet" for n in lin["data"]["lineage"])
    s = gql(c, '{ search(q: "ratio", types: [CALC]) { type name } }').json()["data"]["search"]
    assert s == [{"type": "calc", "name": "Profit Ratio"}] or s[0]["name"] == "Profit Ratio"


def test_graphql_is_per_user_and_needs_auth(api):
    setup(api)
    erin = gql(api.as_("erin"), "{ workbooks { name } }").json()["data"]["workbooks"]
    assert [w["name"] for w in erin] == ["Orders"]
    assert gql(api.anon(), "{ workbooks { name } }").status_code == 401
    bad = gql(api.as_("erin"), "{ nonsense }")
    assert bad.status_code == 200 and bad.json()["errors"]
    pat_header = {"X-Tableau-Auth": "x"}
    assert gql(api.anon(), "{ workbooks { name } }", headers=pat_header).status_code == 401


def test_graphql_accepts_tableau_auth_header(api, rest):
    from fastapi.testclient import TestClient
    setup(api)
    c = rest.as_("admin")
    assert gql(c, "{ workbooks { name } }").status_code == 200   # rest client carries X-Tableau-Auth only
