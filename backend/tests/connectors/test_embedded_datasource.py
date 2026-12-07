# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""D22/D28: a data source made in the editor (POST /api/connect/datasources) runs through /api/query for its author,
honours the live/extract toggle, and is never trusted from the client's copy of the connection."""
import duckdb
import pytest

from tests.metadata.conftest import pill
from tests.server.conftest import api, db  # noqa: F401


@pytest.fixture
def dbfile(tmp_path):
    p = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(p)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1,'East',10.5::DOUBLE),(2,'West',20.0::DOUBLE),(3,'East',5.25::DOUBLE)) v(id,region,sales)")
    con.close()
    return p


def make(api, dbfile, who="carol", mode="live", **extra):
    body = {"name": "Warehouse", "connection": {"kind": "duckdb", "database": dbfile}, "table": "orders", "mode": mode}
    body.update(extra)
    r = api.as_(who).post("/api/connect/datasources", json=body)
    assert r.status_code == 201, r.text
    return r.json()["datasource"]


def sheet(ds_id):
    return {"datasource": ds_id, "columns": [pill("sales", "SUM")], "rows": [pill("region")], "marks": {"type": "bar"}, "filters": [], "sort": []}


def query(api, who, ds, **entry_overrides):
    entry = dict(ds, **entry_overrides)
    wb = {"datasources": [entry], "calcs": [], "parameters": []}
    return api.as_(who).post("/api/query", json={"workbook": wb, "sheet": sheet(ds["id"])})


def totals(r):
    assert r.status_code == 200, r.text
    cols = [c["field"] if isinstance(c, dict) else c for c in r.json()["columns"]]
    ri, si = cols.index("region"), [i for i, c in enumerate(cols) if c and "sales" in str(c).lower()][0]
    return {row[ri]: row[si] for row in r.json()["rows"]}


def test_author_can_query_an_embedded_connector_source(api, dbfile):
    ds = make(api, dbfile)
    assert totals(query(api, "carol", ds)) == {"East": 15.75, "West": 20.0}


def test_other_users_cannot_use_someone_elses_private_source(api, dbfile):
    ds = make(api, dbfile)
    r = query(api, "erin", ds)
    assert r.status_code == 403 and "publish" in r.json()["detail"].lower()
    assert totals(query(api, "admin", ds)) == {"East": 15.75, "West": 20.0}          # administrators may


def test_client_cannot_change_the_stored_connection(api, dbfile, tmp_path):
    ds = make(api, dbfile)
    other = str(tmp_path / "other.duckdb")
    duckdb.connect(other).execute("CREATE TABLE orders AS SELECT 99 AS id, 'Mars' AS region, 1.0 AS sales")
    tampered = dict(ds["connection"], database=other, host="evil.example", secret_ref="store:" + "a" * 32)
    r = query(api, "carol", ds, connection=tampered, kind="postgres", table="secrets")
    assert totals(r) == {"East": 15.75, "West": 20.0}                                # the stored definition wins


def test_unknown_embedded_id_is_not_found(api, dbfile):
    ghost = {"id": "ds_ghost_1234", "name": "Ghost", "kind": "duckdb", "connection": {"database": dbfile}, "table": "orders"}
    assert query(api, "carol", ghost).status_code in (403, 404)


def test_live_extract_toggle(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "ext"))
    monkeypatch.setenv("CHARTLANE_QUERY_CACHE_TTL", "0")           # the result cache would (rightly) serve the first live answer for a minute
    from chartlane.connectors import qcache
    qcache.reset()
    ds = make(api, dbfile, mode="extract", extract={"mode": "full", "key": ""})
    assert totals(query(api, "carol", ds)) == {"East": 15.75, "West": 20.0}          # no extract yet: falls back to live
    r = api.as_("carol").post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": ""})
    assert r.status_code == 200 and r.json()["run"]["status"] == "success"
    from chartlane.data import run
    run.close_pools()                                      # the server holds the file open: let go before the test edits it
    duckdb.connect(dbfile).execute("INSERT INTO orders VALUES (4, 'West', 100.0)")
    assert totals(query(api, "carol", ds, mode="extract")) == {"East": 15.75, "West": 20.0}      # served from the extract
    assert totals(query(api, "carol", ds, mode="live")) == {"East": 15.75, "West": 120.0}        # the toggle: live again
    api.as_("carol").post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": ""})
    assert totals(query(api, "carol", ds, mode="extract")) == {"East": 15.75, "West": 120.0}     # refreshed
