# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Scheduled extract refresh end to end: published data source -> refresh job -> Parquet extract -> /api/query."""
import datetime as dt

import duckdb
from chartlane.data.run import close_pools
import pytest

from chartlane.extracts.store import ExtractStore
from chartlane.jobs import queue as q
from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker

from ..server.conftest import wb_content

NOW = dt.datetime(2026, 11, 22, 5, 16)
Q = "/api/query"


@pytest.fixture
def x(api, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "extracts"))
    path = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(path)
    con.execute("CREATE TABLE sales(id INTEGER, Region VARCHAR, Sales DOUBLE)")
    con.execute("INSERT INTO sales VALUES (1, 'East', 100.0), (2, 'West', 250.0)")
    con.close()
    api.wh = path
    api.store = ExtractStore(str(tmp_path / "extracts"))
    pid = api.project("Sales")
    api.pid = pid
    content = {"kind": "duckdb", "connection": {"database": path}, "table": "sales", "extract": {"enabled": True, "mode": "full"}}
    api.ds = api.as_("admin").post("/api/server/datasources/publish", json={"name": "WH", "projectId": pid, "connectionType": "duckdb", "content": content}).json()
    api.wb = api.as_("admin").post("/api/server/workbooks/publish", json={"name": "Live", "projectId": pid, "content": wb_content("Live", published=api.ds["id"])}).json()
    return api


def worker(x):
    return Worker(x.factory, worker_id="t", handlers=None)


def make_task(x, **params):
    with x.factory() as db:
        s = sch.create_schedule(db, x.site_id, "Refresh %d" % len(params), "daily", time_of_day="05:15", deadline_utc="06:50", now=dt.datetime(2026, 11, 22, 4, 0))
        t = sch.add_task(db, x.site_id, "extract_refresh", "datasource", x.ds["id"], dict({"mode": "full"}, **params), owner_id=x.uid["admin"], schedule_id=s.id)
        db.commit()
        return t.id


def job(x):
    with x.factory() as db:
        j = db.query(JobRow).filter(~JobRow.kind.in_(["mail", "purge"])).order_by(JobRow.id.desc()).first()
        return dict(status=j.status, result=j.result, error=j.error, attempts=j.attempts, id=j.id)


def query(x, user="admin"):
    who = {"field": "Who", "agg": "NONE", "discrete": True}
    b = {"workbookId": x.wb["id"],
         "workbook": {"datasources": [{"id": "ds1", "name": "WH", "published": {"id": x.ds["id"]}}], "calcs": [{"datasource": "ds1", "name": "Who", "formula": "USERNAME()"}], "parameters": []},
         "sheet": {"datasource": "ds1", "columns": [who], "rows": [{"field": "Sales", "agg": "SUM"}], "marks": {"type": "bar"}}}
    return x.as_(user).post(Q, json=b)


def total(resp):
    assert resp.status_code == 200, resp.text
    return sum(r[-1] for r in resp.json()["rows"])


def test_scheduled_full_refresh_creates_the_extract(x):
    make_task(x)
    assert worker(x).run_once(now=NOW) is True
    j = job(x)
    assert j["status"] == "succeeded", j
    assert j["result"]["rows"] == 2 and j["result"]["mode"] == "full" and j["result"]["status"] == "success"
    ds_key = "published-%d" % x.ds["id"]
    assert x.store.exists(ds_key)
    runs = x.store.runs(ds_key)
    assert len(runs) == 1 and runs[0].status == "success" and runs[0].rows == 2


def test_queries_use_the_extract_once_it_exists(x):
    assert total(query(x)) == 350.0                                   # no extract yet: live source
    make_task(x)
    worker(x).run_once(now=NOW)
    close_pools()      # the query path holds the warehouse file open read-only; release it before this test writes to it
    con = duckdb.connect(x.wh); con.execute("DROP TABLE sales"); con.close()      # the warehouse is gone ...
    r = query(x)
    assert total(r) == 350.0 and r.json()["rows"][0][0] == "admin"    # ... the extract answers, as the signed-in user
    close_pools()
    con = duckdb.connect(x.wh); con.execute("CREATE TABLE sales(id INTEGER, Region VARCHAR, Sales DOUBLE)"); con.execute("INSERT INTO sales VALUES (9, 'North', 1000.0)"); con.close()
    assert total(query(x)) == 350.0                                   # still the extract until the next refresh
    tid = make_task(x, mode="full")
    worker(x).run_once(now=NOW + dt.timedelta(minutes=1))
    assert total(query(x)) == 1000.0


def test_incremental_refresh_adds_only_new_keys(x):
    make_task(x)
    worker(x).run_once(now=NOW)
    con = duckdb.connect(x.wh); con.execute("INSERT INTO sales VALUES (3, 'South', 500.0), (4, 'North', 60.0)"); con.close()
    with x.factory() as db:
        t = sch.add_task(db, x.site_id, "extract_refresh", "datasource", x.ds["id"], {"mode": "incremental", "key": "id"}, owner_id=x.uid["admin"])
        db.commit(); tid = t.id
        sch.run_task_now(db, tid, x.site_id, now=NOW + dt.timedelta(minutes=2)); db.commit()
    worker(x).run_once(now=NOW + dt.timedelta(minutes=2))
    r = job(x)["result"]
    assert r["mode"] == "incremental" and r["rowsAdded"] == 2 and r["rows"] == 4
    assert total(query(x)) == 910.0


def test_failed_refresh_keeps_the_old_extract_and_retries(x):
    make_task(x)
    worker(x).run_once(now=NOW)
    assert total(query(x)) == 350.0
    con = duckdb.connect(x.wh); con.execute("DROP TABLE sales"); con.close()
    with x.factory() as db:
        tid = db.query(JobRow).first().task_id
        sch.run_task_now(db, tid, x.site_id, now=NOW + dt.timedelta(minutes=5)); db.commit()
    w = worker(x)
    assert w.run_once(now=NOW + dt.timedelta(minutes=5)) is True
    j = job(x)
    assert j["status"] == "queued" and j["error"] and j["attempts"] == 1          # retry scheduled
    assert x.store.exists("published-%d" % x.ds["id"]) and total(query(x)) == 350.0
    assert x.store.runs("published-%d" % x.ds["id"])[-1].status == "failed"


def test_missed_deadline_is_reported_in_the_result(x):
    early = dt.datetime(2026, 11, 22, 3, 0)                           # before the schedule's 05:15 slot: only the manual run exists
    tid = make_task(x)
    with x.factory() as db:
        j = sch.run_task_now(db, tid, x.site_id, now=early)
        j.deadline = dt.datetime(2000, 1, 1)                          # long gone
        db.commit()
    assert worker(x).run_once(now=early) is True
    r = job(x)
    assert r["status"] == "succeeded" and r["result"]["missedDeadline"] is True


def test_unknown_or_foreign_datasource_fails_permanently(x):
    with x.factory() as db:
        t = sch.add_task(db, x.site_id, "extract_refresh", "datasource", 424242, {"mode": "full"})
        j = sch.run_task_now(db, t.id, x.site_id, now=NOW); db.commit()
    worker(x).run_once(now=NOW)
    r = job(x)
    assert r["status"] == "failed" and r["attempts"] == 1 and "not found" in r["error"].lower(), r
