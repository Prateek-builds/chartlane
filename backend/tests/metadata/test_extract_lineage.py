# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""final-19: imported extract data sources show up correctly in GraphQL and the catalogue."""
import pytest

from tests.metadata.conftest import pill
from tests.server.conftest import api, db  # noqa: F401


def gql(c, query):
    r = c.post("/api/metadata/graphql", json={"query": query})
    assert r.status_code == 200, r.text
    assert "errors" not in r.json(), r.json()["errors"]
    return r.json()["data"]


EXTRACT_IMPORTER = {"name": "Sales Extract", "connection": {"kind": "extract", "mode": "extract"},
                    "relation": {"type": "table", "table": "[Extract].[Extract]"}, "extract": {"tables": [{"name": "Extract", "rows": 3}], "parquet": None},
                    "fields": [{"name": "Region", "datatype": "string", "role": "dimension"}, {"name": "Sales", "datatype": "real", "role": "measure"}]}


def workbook(did, name="extract_sales", ds_name="Sales Extract"):
    return {"chartlane": "0.2", "name": name,
            "datasources": [{"id": "ds_se", "name": ds_name, "published": {"id": did, "name": ds_name}, "connection": {"kind": "extract"},
                             "relation": {"type": "table", "table": "[Extract].[Extract]"},
                             "fields": [{"name": "Region", "datatype": "string", "role": "dimension"}, {"name": "Sales", "datatype": "real", "role": "measure"}]}],
            "calcs": [], "parameters": [],
            "sheets": {"By Region": {"datasource": "ds_se", "columns": [pill("Sales", "SUM")], "rows": [pill("Region")], "marks": {"type": "bar"}, "filters": [], "sort": []}},
            "dashboards": {}, "order": ["By Region"]}


@pytest.fixture
def source_site(api):
    pid = api.project("Finance")
    c = api.as_("admin")
    content = {"datasource": {"name": "Sales Extract", "kind": "extract", "extract": {"parquet": None}}, "importer": EXTRACT_IMPORTER}
    did = c.post("/api/server/datasources/publish", json={"name": "extract_sales - Sales Extract", "projectId": pid, "content": content, "connectionType": "extract"}).json()["id"]
    wid = c.post("/api/server/workbooks/publish", json={"name": "extract_sales", "projectId": pid, "content": workbook(did, ds_name="extract_sales - Sales Extract")}).json()["id"]
    return {"c": c, "did": did, "wid": wid, "pid": pid}


def test_has_extracts_and_upstream_tables_of_an_imported_extract(source_site):
    d = gql(source_site["c"], "{ publishedDatasourcesConnection { nodes { name luid hasExtracts extractLastRefreshTime upstreamTables { name fullName } downstreamWorkbooks { name } } } }")["publishedDatasourcesConnection"]["nodes"]
    n = [x for x in d if x["luid"] == str(source_site["did"])][0]
    assert n["hasExtracts"] is True and n["extractLastRefreshTime"] is None
    assert [t["fullName"] for t in n["upstreamTables"]] == ["Extract.Extract"]
    assert [w["name"] for w in n["downstreamWorkbooks"]] == ["extract_sales"]


def test_extract_last_refresh_time_comes_from_the_extract_runs(source_site):
    import datetime as dt
    from chartlane.extracts.store import RunRecord
    from chartlane.jobs import stores
    store = stores.get_extract_store()
    key = stores.extract_key(source_site["did"])
    store.add_run(RunRecord(ds_id=key, mode="full", status="success", rows=3, rows_added=3, started="2026-11-20T10:00:00", finished="2026-11-20T10:00:05", seconds=5.0))
    store.add_run(RunRecord(ds_id=key, mode="full", status="failed", rows=0, rows_added=0, started="2026-11-21T10:00:00", finished="2026-11-21T10:00:01", seconds=1.0, error="x"))
    d = gql(source_site["c"], "{ publishedDatasourcesConnection { nodes { luid hasExtracts extractLastRefreshTime } } }")["publishedDatasourcesConnection"]["nodes"]
    n = [x for x in d if x["luid"] == str(source_site["did"])][0]
    assert n["extractLastRefreshTime"].startswith("2026-11-20T10:00:05")          # last SUCCESSFUL run


def test_database_table_downstream_workbooks_for_extract_tables(source_site):
    d = gql(source_site["c"], '{ databaseTablesConnection(filter: {name: "Extract"}) { nodes { name fullName downstreamWorkbooks { name } } totalCount } }')["databaseTablesConnection"]
    assert d["totalCount"] >= 1
    assert {w["name"] for n in d["nodes"] if n["fullName"] == "Extract.Extract" for w in n["downstreamWorkbooks"]} == {"extract_sales"}
    assert all(n["downstreamWorkbooks"] for n in d["nodes"])                      # no table of the published source is left without its workbook


def test_live_source_with_an_extract_setting_and_nested_origin(api):
    pid = api.project("P")
    c = api.as_("admin")
    origin = {"datasource": {"name": "PG", "kind": "postgres", "connection": {"host": "h", "database": "d", "identity": "none"}, "table": "public.orders",
                             "extract": {"enabled": True, "mode": "full"}}, "importer": {"name": "PG"}}
    did = c.post("/api/server/datasources/publish", json={"name": "PG", "projectId": pid, "content": origin, "connectionType": "postgres"}).json()["id"]
    flat = {"kind": "postgres", "connection": {"host": "h", "database": "d", "identity": "none"}, "table": "public.flat", "mode": "extract"}
    fid = c.post("/api/server/datasources/publish", json={"name": "FLAT", "projectId": pid, "content": flat, "connectionType": "postgres"}).json()["id"]
    live = {"kind": "postgres", "connection": {"host": "h", "database": "d", "identity": "none"}, "table": "public.live", "mode": "live"}
    lid = c.post("/api/server/datasources/publish", json={"name": "LIVE", "projectId": pid, "content": live, "connectionType": "postgres"}).json()["id"]
    d = gql(c, "{ publishedDatasourcesConnection { nodes { luid name hasExtracts upstreamTables { fullName } } } }")["publishedDatasourcesConnection"]["nodes"]
    by = {x["luid"]: x for x in d}
    assert by[str(did)]["hasExtracts"] is True and [t["fullName"] for t in by[str(did)]["upstreamTables"]] == ["public.orders"]
    assert by[str(fid)]["hasExtracts"] is True and by[str(lid)]["hasExtracts"] is False


def test_workbook_level_has_extracts_and_catalogue_lineage(source_site):
    c = source_site["c"]
    d = gql(c, "{ workbooks { name upstreamDatasources { name hasExtracts } } }")["workbooks"]
    assert d[0]["upstreamDatasources"][0]["hasExtracts"] is True
    u = c.get("/api/catalog/usage", params={"field": "Sales"}).json()["reports"]
    assert [r["workbook"]["name"] for r in u] == ["extract_sales"] and u[0]["sheets"] == ["By Region"]
    t = c.get("/api/catalog/usage", params={"table": "Extract.Extract"}).json()["reports"]
    assert [r["workbook"]["name"] for r in t] == ["extract_sales"]
    nodes = [n for n in c.get("/api/catalog/search", params={"q": "Extract", "type": "table"}).json()["results"] if n["type"] == "table"]
    assert nodes
    for n in nodes:
        lin = c.get("/api/catalog/lineage", params={"node": n["id"], "direction": "downstream"}).json()
        assert any(x["kind"] == "workbook" and x["name"] == "extract_sales" for x in lin["nodes"]), n


def test_search_reports_the_workbook_as_user_of_the_published_source(source_site):
    hits = source_site["c"].get("/api/catalog/search", params={"q": "Sales Extract"}).json()["results"]
    pub = [h for h in hits if h["type"] == "datasource" and "extract_sales" in h["name"]]
    assert pub and pub[0]["usedBy"] >= 1
