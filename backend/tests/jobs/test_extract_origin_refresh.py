# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-11: the refresh job understands the data source shape M14/M13 publish (nested `datasource`, origin + extract block)."""
import datetime as dt

import duckdb
import pytest

from chartlane.extracts.store import ExtractStore
from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow, Task
from chartlane.jobs.worker import Worker

NOW = dt.datetime(2026, 11, 22, 5, 16)


@pytest.fixture
def xo(api, tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "extracts"))
    path = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(path)
    con.execute("CREATE TABLE sales(id INTEGER, Region VARCHAR, Sales DOUBLE)")
    con.execute("INSERT INTO sales VALUES (1, 'East', 100.0), (2, 'West', 250.0)")
    con.close()
    api.wh, api.store, api.pid = path, ExtractStore(str(tmp_path / "extracts")), api.project("Sales")
    return api


def publish(x, description, name="WH"):
    content = {"datasource": description, "importer": {"name": name}, "name": name}        # the shape the importer / migration publish
    r = x.as_("admin").post("/api/server/datasources/publish", json={"name": name, "projectId": x.pid, "connectionType": description["kind"],
                                                                      "content": content})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def run_task(x, ds_id, now, **params):
    with x.factory() as db:
        t = sch.add_task(db, x.site_id, "extract_refresh", "datasource", ds_id, params, owner_id=x.uid["admin"])
        db.commit()
        tid = t.id
        sch.run_task_now(db, tid, x.site_id, now=now)
        db.commit()
    Worker(x.factory, worker_id="t", handlers=None).run_once(now=now)
    with x.factory() as db:
        j = db.query(JobRow).filter(~JobRow.kind.in_(["mail", "purge"])).order_by(JobRow.id.desc()).first()
        return tid, dict(status=j.status, result=j.result, error=j.error, attempts=j.attempts)


def test_nested_description_refreshes_from_the_origin(xo):
    ds = publish(xo, {"kind": "duckdb", "connection": {"database": xo.wh}, "table": "sales", "extract": {"enabled": True, "mode": "full"}})
    _, j = run_task(xo, ds, NOW)
    assert j["status"] == "succeeded", j
    assert j["result"]["rows"] == 2 and j["result"]["mode"] == "full" and xo.store.exists("published-%d" % ds)


def test_mode_and_key_come_from_the_extract_block_when_the_task_has_none(xo):
    ds = publish(xo, {"kind": "duckdb", "connection": {"database": xo.wh}, "table": "sales",
                      "extract": {"enabled": True, "mode": "incremental", "key": "id"}})
    run_task(xo, ds, NOW)                                                        # first run: nothing to be incremental on
    con = duckdb.connect(xo.wh); con.execute("INSERT INTO sales VALUES (3, 'South', 500.0)"); con.close()
    _, j = run_task(xo, ds, NOW + dt.timedelta(minutes=2))
    assert j["status"] == "succeeded" and j["result"]["mode"] == "incremental" and j["result"]["rowsAdded"] == 1 and j["result"]["rows"] == 3


def test_missing_credentials_fail_the_job_once_and_show_as_the_task_status(xo):
    ds = publish(xo, {"kind": "exasol", "connection": {"host": "exasol.example.internal", "port": 8563, "secret_ref": None,
                                                        "identity": "initial_sql"}, "table": "SALES.ORDERS",
                      "extract": {"enabled": True, "mode": "full"}})
    tid, j = run_task(xo, ds, NOW)
    # M18 final-20: waiting for credentials is a FAILED job (alerts and deadlines fire), without retries; the task shows the reason
    assert j["status"] == "failed" and j["attempts"] == 1 and j["error"].startswith("credentials needed")
    with xo.factory() as db:
        assert db.get(Task, tid).last_status == "credentials_needed"


def test_a_static_extract_still_cannot_be_refreshed(xo):
    ds = publish(xo, {"kind": "extract", "extract": {"enabled": True, "mode": "full"}})
    _, j = run_task(xo, ds, NOW)
    assert j["status"] != "succeeded" and "cannot be refreshed" in (j["error"] or "")
