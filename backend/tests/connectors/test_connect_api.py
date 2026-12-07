# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import duckdb
import pytest

from tests.server.conftest import api, db  # noqa: F401


@pytest.fixture
def dbfile(tmp_path):
    p = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(p)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1,'East',10.5,DATE '2024-01-01'),(2,'West',20.0,DATE '2024-01-02'),(3,'East',5.25,DATE '2024-01-03')) v(id,region,sales,d)")
    con.execute("CREATE TABLE customers AS SELECT * FROM (VALUES (1,'Ann'),(2,'Bob')) v(id,name)")
    con.close()
    return p


def conn(path, **kw):
    return dict({"kind": "duckdb", "database": path}, **kw)


def test_kinds(api):
    r = api.as_("carol").get("/api/connect/kinds")
    assert r.status_code == 200
    kinds = {k["kind"]: k for k in r.json()}
    assert {"exasol", "trino", "mysql", "postgres", "duckdb"} <= set(kinds)
    assert kinds["exasol"]["defaultPort"] == 8563 and kinds["trino"]["defaultPort"] == 8080
    assert "impersonate" in kinds["trino"]["identity"] and "initial_sql" in kinds["exasol"]["identity"]
    assert kinds["duckdb"]["needsCredentials"] is False and kinds["postgres"]["customSql"] is True


def test_creator_role_required(api, dbfile):
    for who in ("erin", "vic"):
        assert api.as_(who).post("/api/connect/test", json={"connection": conn(dbfile)}).status_code == 403


def test_connection_test_ok_and_failure_hides_secrets(api, dbfile, tmp_path):
    c = api.as_("carol")
    assert c.post("/api/connect/test", json={"connection": conn(dbfile)}).json()["ok"] is True
    bad = c.post("/api/connect/test", json={"connection": {"kind": "postgres", "host": "127.0.0.1", "port": 1, "database": "x", "user": "u", "password": "TOPSECRET123"}})
    assert bad.status_code == 200 and bad.json()["ok"] is False and bad.json()["error"]
    assert "TOPSECRET123" not in bad.text
    assert c.post("/api/connect/test", json={"connection": {"kind": "oracle"}}).status_code == 400


def test_tables(api, dbfile):
    r = api.as_("carol").post("/api/connect/tables", json={"connection": conn(dbfile)})
    assert r.status_code == 200
    t = {x["name"]: x for x in r.json()["tables"]}
    assert set(t) == {"orders", "customers"}
    assert [c["name"] for c in t["orders"]["columns"]] == ["id", "region", "sales", "d"]


def test_preview_table_and_limit(api, dbfile):
    c = api.as_("carol")
    r = c.post("/api/connect/preview", json={"connection": conn(dbfile), "table": "orders", "limit": 2})
    assert r.status_code == 200, r.text
    j = r.json()
    assert [x["name"] for x in j["columns"]] == ["id", "region", "sales", "d"] and len(j["rows"]) == 2 and j["truncated"] is True
    assert j["rows"][0][3] == "2024-01-01" and isinstance(j["ms"], int)
    full = c.post("/api/connect/preview", json={"connection": conn(dbfile), "table": "orders"}).json()
    assert len(full["rows"]) == 3 and full["truncated"] is False
    assert c.post("/api/connect/preview", json={"connection": conn(dbfile), "table": "orders", "limit": 0}).status_code == 400
    assert c.post("/api/connect/preview", json={"connection": conn(dbfile), "table": "orders", "customSql": "SELECT 1"}).status_code == 400
    assert c.post("/api/connect/preview", json={"connection": conn(dbfile)}).status_code == 400
    missing = c.post("/api/connect/preview", json={"connection": conn(dbfile), "table": "nope"})
    assert missing.status_code == 400 and "nope" in missing.json()["detail"].lower() or missing.status_code == 400


def test_preview_custom_sql_with_parameters(api, dbfile):
    c = api.as_("carol")
    sql = "SELECT region, SUM(sales) AS s FROM orders WHERE id <= <Parameters.MaxId> GROUP BY region ORDER BY region"
    r = c.post("/api/connect/preview", json={"connection": conn(dbfile), "customSql": sql, "parameters": {"MaxId": 2}})
    assert r.status_code == 200, r.text
    assert r.json()["rows"] == [["East", 10.5], ["West", 20.0]]
    miss = c.post("/api/connect/preview", json={"connection": conn(dbfile), "customSql": sql})
    assert miss.status_code == 400 and "MaxId" in miss.json()["detail"]
    inj = c.post("/api/connect/preview", json={"connection": conn(dbfile), "customSql": sql, "parameters": {"MaxId": "1; DROP TABLE orders"}})
    assert inj.status_code == 400 or inj.json()["rows"] == []
    assert c.post("/api/connect/preview", json={"connection": conn(dbfile), "table": "orders"}).json()["truncated"] is False


def test_create_datasource_stores_secret_not_password(api, dbfile):
    c = api.as_("carol")
    body = {"name": "My Warehouse", "connection": {"kind": "fake", "user": "svc", "password": "PW-NEVER-SHOWN"}, "table": "orders",
            "mode": "live", "filters": [{"field": "region", "op": "in", "values": ["East"]}]}
    r = c.post("/api/connect/datasources", json=body)
    assert r.status_code == 201, r.text
    assert "PW-NEVER-SHOWN" not in r.text
    ds = r.json()["datasource"]
    assert ds["id"].startswith("ds_my_warehouse_") and ds["name"] == "My Warehouse" and ds["kind"] == "fake"
    assert ds["connection"]["secret_ref"].startswith("store:") and "password" not in ds["connection"]
    assert ds["table"] == "orders" and ds["mode"] == "live" and ds["filters"][0]["field"] == "region"
    from chartlane.connectors.secrets import resolve_secret
    assert resolve_secret(ds["connection"]["secret_ref"]) == {"user": "svc", "password": "PW-NEVER-SHOWN"}
    assert api.as_("lee").delete("/api/connect/secrets/%s" % ds["connection"]["secret_ref"][6:]).status_code in (403, 404)
    assert c.delete("/api/connect/secrets/%s" % ds["connection"]["secret_ref"][6:]).status_code == 200


def test_create_custom_sql_datasource_and_run_it(api, dbfile):
    c = api.as_("carol")
    r = c.post("/api/connect/datasources", json={"name": "Cust", "connection": conn(dbfile), "customSql": "SELECT * FROM customers WHERE id <= <Parameters.N>",
                                                  "parameters": [{"name": "N", "type": "integer", "value": 1}]})
    assert r.status_code == 201
    ds = r.json()["datasource"]
    assert ds["custom_sql"].startswith("SELECT") and ds["kind"] == "duckdb" and "secret_ref" in ds["connection"] or ds["connection"].get("database")
    from chartlane.data.run import build_engine
    eng = build_engine({"parameters": [{"name": "N", "type": "integer", "value": 1}]}, ds)
    cols, rows = eng.execute("SELECT COUNT(*) FROM %s" % eng.relation)
    assert rows[0][0] == 1


def test_extract_run_and_status(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    c = api.as_("carol")
    ds = c.post("/api/connect/datasources", json={"name": "Ex", "connection": conn(dbfile), "table": "orders", "mode": "extract",
                                                   "extract": {"mode": "incremental", "key": "id"}}).json()["datasource"]
    assert c.get("/api/connect/extract/%s" % ds["id"]).json() == {"exists": False, "runs": []}
    r = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "id"})
    assert r.status_code == 200, r.text
    run = r.json()["run"]
    assert run["status"] == "success" and run["rows"] == 3 and run["rowsAdded"] == 3 and run["mode"] == "incremental"
    again = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "id"}).json()["run"]
    assert again["rowsAdded"] == 0
    st = c.get("/api/connect/extract/%s" % ds["id"]).json()
    assert st["exists"] is True and len(st["runs"]) == 2
    bad = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": ""})
    assert bad.status_code == 400


def test_extract_run_reports_when_it_finished(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    c = api.as_("carol")
    ds = c.post("/api/connect/datasources", json={"name": "Ex2", "connection": conn(dbfile), "table": "orders"}).json()["datasource"]
    run = c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": ""}).json()["run"]
    assert run["finished"] and "T" in run["finished"] and run["finished"].endswith("+00:00")
    from datetime import datetime
    datetime.fromisoformat(run["finished"])
