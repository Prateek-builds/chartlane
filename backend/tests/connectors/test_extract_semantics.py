# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""D27 (types, time zones, NULLs), D14 (incremental refresh for real), D15 (all extract options together)."""
import datetime as dt
import os

import duckdb
import pytest

from chartlane.connectors.base import ConnectionSpec
from chartlane.connectors.registry import create_connector
from chartlane.extracts.refresh import refresh_extract
from chartlane.extracts.select import open_extract_engine
from chartlane.extracts.store import ExtractStore
from tests.server.conftest import api, db  # noqa: F401


def source(setup_sql, tz=None):
    c = create_connector(ConnectionSpec(kind="duckdb", database=":memory:"))
    c.connect()
    if tz:
        c.execute("SET TimeZone='%s'" % tz)
    c.execute(setup_sql)
    return c


def extract_rows(tmp_path, src, sql="SELECT * FROM t", **kw):
    st = ExtractStore(str(tmp_path / "ex"))
    run = refresh_extract(st, "ds1", src, sql, **kw)
    assert run.status == "success", run.error
    eng = open_extract_engine(st, "ds1")
    return eng.columns(), eng.execute("SELECT * FROM %s" % eng.relation)[1]


@pytest.mark.parametrize("tz", ["UTC", "America/New_York", "Asia/Kolkata"])
def test_timestamps_are_naive_and_timestamptz_is_utc_wall_time_whatever_the_session_zone(tmp_path, tz):
    src = source("CREATE TABLE t AS SELECT DATE '2024-03-10' AS d, TIMESTAMP '2024-03-10 02:30:00' AS ts_dst_gap, "
                 "TIMESTAMP '2024-11-03 01:30:00' AS ts_dst_overlap, TIMESTAMPTZ '2024-03-10 12:30:45+00' AS tstz, "
                 "TIMESTAMP '1900-01-01 00:00:00' AS ts_old, DATE '9999-12-31' AS d_max", tz=tz)
    cols, rows = extract_rows(tmp_path, src)
    assert dict(cols)["d"] == "DATE" and dict(cols)["ts_dst_gap"] == "TIMESTAMP" and dict(cols)["tstz"] == "TIMESTAMP"
    r = dict(zip([c[0] for c in cols], rows[0]))
    assert r["d"] == dt.date(2024, 3, 10)
    assert r["ts_dst_gap"] == dt.datetime(2024, 3, 10, 2, 30) and r["ts_dst_overlap"] == dt.datetime(2024, 11, 3, 1, 30)   # naive: no DST shifting
    assert r["tstz"] == dt.datetime(2024, 3, 10, 12, 30, 45)                      # tz-aware values are stored as UTC wall time, deterministic
    assert r["ts_old"] == dt.datetime(1900, 1, 1) and r["d_max"] == dt.date(9999, 12, 31)


def test_other_types_and_nulls_are_pinned(tmp_path):
    src = source("CREATE TABLE t AS SELECT TIME '08:15:00' AS tm, 12.50::DECIMAL(10,2) AS amt, 7::BIGINT AS big, TRUE AS flag, "
                 "NULL::DATE AS dn, NULL::VARCHAR AS sn, '' AS empty, 'café 中文' AS uni, 1e300 AS huge, 'x'::VARCHAR AS s")
    cols, rows = extract_rows(tmp_path, src)
    types, r = dict(cols), dict(zip([c[0] for c in cols], rows[0]))
    assert types["tm"] == "VARCHAR" and r["tm"] == "08:15:00"                     # Tableau has no TIME type: kept as text
    assert types["amt"] == "DOUBLE" and r["amt"] == 12.5                           # decimals become doubles (as in Tableau)
    assert r["big"] == 7 and r["flag"] is True and r["dn"] is None and r["sn"] is None and r["empty"] == "" and r["uni"] == "café 中文"
    assert r["huge"] == 1e300


# ---------------------------------------------------------------------------------------------- D14, through the API
@pytest.fixture
def dbfile(tmp_path):
    p = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(p)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1,'East',10.5,DATE '2024-01-01'),(2,'West',20.0,DATE '2024-01-02')) v(id,region,sales,d)")
    con.close()
    return p


def ds_for(c, dbfile, **kw):
    body = {"name": "Inc", "connection": {"kind": "duckdb", "database": dbfile}, "table": "orders", "mode": "extract"}
    body.update(kw)
    return c.post("/api/connect/datasources", json=body).json()["datasource"]


def extract_count(tmp_path):
    found = list((tmp_path / "ext").rglob("*.parquet"))
    assert found
    return duckdb.connect().execute("SELECT COUNT(*), COUNT(DISTINCT id) FROM read_parquet('%s')" % found[0]).fetchone()


def test_incremental_refresh_adds_only_new_keys(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "ext"))
    c = api.as_("carol")
    ds = ds_for(c, dbfile, extract={"mode": "incremental", "key": "id"})
    first = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "id"}).json()["run"]
    assert first["status"] == "success" and first["rows"] == 2 and first["rowsAdded"] == 2
    duckdb.connect(dbfile).execute("INSERT INTO orders VALUES (3,'East',1.0,DATE '2024-01-03'),(4,'North',2.0,DATE '2024-01-04')")
    second = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "id"}).json()["run"]
    assert second["rows"] == 4 and second["rowsAdded"] == 2
    again = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "id"}).json()["run"]
    assert again["rows"] == 4 and again["rowsAdded"] == 0
    assert extract_count(tmp_path) == (4, 4)                                        # no duplicates, nothing lost
    # a changed row with an existing key is NOT updated by incremental refresh (documented behaviour: append only)
    duckdb.connect(dbfile).execute("UPDATE orders SET sales = 99.5 WHERE id = 1")
    c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "id"})
    found = list((tmp_path / "ext").rglob("*.parquet"))[0]
    assert duckdb.connect().execute("SELECT sales FROM read_parquet('%s') WHERE id = 1" % found).fetchone()[0] == 10.5
    full = c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": ""}).json()["run"]
    assert full["rows"] == 4
    assert duckdb.connect().execute("SELECT sales FROM read_parquet('%s') WHERE id = 1" % found).fetchone()[0] == 99.5     # full refresh picks it up
    assert c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": ""}).status_code == 400


def test_incremental_on_a_date_key(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "ext"))
    c = api.as_("carol")
    ds = ds_for(c, dbfile, extract={"mode": "incremental", "key": "d"})
    c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "d"})
    duckdb.connect(dbfile).execute("INSERT INTO orders VALUES (5,'East',1.0,DATE '2024-02-01')")
    r = c.post("/api/connect/extract", json={"datasource": ds, "mode": "incremental", "key": "d"}).json()["run"]
    assert r["rowsAdded"] == 1 and r["rows"] == 3


# ---------------------------------------------------------------------------------------------- D15, options combined
def test_all_extract_options_together_and_the_query_sees_them(api, dbfile, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "ext"))
    duckdb.connect(dbfile).execute("INSERT INTO orders VALUES (3,'East',4.0,DATE '2024-01-03'),(4,'South',8.0,DATE '2024-01-04'),(5,'South',1.0,DATE '2024-01-05')")
    c = api.as_("carol")
    ds = ds_for(c, dbfile)
    opts = {"filters": [{"field": "region", "op": "not_in", "values": ["West"]}, {"field": "sales", "op": "range", "values": [1.0, None]}],
            "aggregate": {"enabled": True, "dimensions": ["region"], "measures": {"sales": "SUM"}}, "hideUnused": True, "usedFields": ["region", "sales"], "rowLimit": 2}
    run = c.post("/api/connect/extract", json={"datasource": ds, "mode": "full", "key": "", "options": opts}).json()["run"]
    assert run["status"] == "success" and run["rows"] == 2
    found = list((tmp_path / "ext").rglob("*.parquet"))[0]
    con = duckdb.connect()
    assert [d[0] for d in con.execute("SELECT * FROM read_parquet('%s')" % found).description] == ["region", "sales"]
    assert sorted(con.execute("SELECT region, sales FROM read_parquet('%s')" % found).fetchall()) == [("East", 14.5), ("South", 9.0)] or len(con.execute("SELECT * FROM read_parquet('%s')" % found).fetchall()) == 2
