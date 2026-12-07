# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M8 hardening: retention purge, audit trail of task changes, extract freshness, underlying-data export, robust /api/query."""
import datetime as dt

import pytest

from chartlane.jobs import maintenance, queue as q, scheduler as sch
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker
from chartlane.server import models as m

NOW = dt.datetime(2026, 11, 22, 5, 16)
S = "/api/server"


def days(n):
    return dt.timedelta(days=n)


# ---------------------------------------------------------------- retention purge
def test_purge_old_removes_only_old_finished_rows_and_dead_sessions(db, world):
    old_ok = q.enqueue(db, "k", now=NOW - days(60)); q.complete(db, q.claim(db, "w", now=NOW - days(60)), now=NOW - days(59))
    old_fail = q.enqueue(db, "k", now=NOW - days(40)); q.fail(db, q.claim(db, "w", now=NOW - days(40)), "x", now=NOW - days(40), retry=False)
    new_ok = q.enqueue(db, "k", now=NOW - days(2)); q.complete(db, q.claim(db, "w", now=NOW - days(2)), now=NOW - days(2))
    queued_old = q.enqueue(db, "k", now=NOW - days(90), run_at=NOW + days(5))          # still waiting: never purged
    db.add(m.AuthSession(id="dead1", user_id=world.carol.id, site_id=world.site.id, expires_at=NOW - days(20), revoked=False))
    db.add(m.AuthSession(id="dead2", user_id=world.carol.id, site_id=world.site.id, expires_at=NOW + days(1), revoked=True, created_at=NOW - days(20)))
    db.add(m.AuthSession(id="live", user_id=world.carol.id, site_id=world.site.id, expires_at=NOW + days(1), revoked=False))
    db.flush()
    out = maintenance.purge_old(db, NOW, retention_days=30)
    assert out["jobs"] == 2 and out["sessions"] == 2
    ids = {j.id for j in db.query(JobRow)}
    assert ids == {new_ok.id, queued_old.id}
    assert {s.id for s in db.query(m.AuthSession)} == {"live"}


def test_daily_purge_is_enqueued_once_per_day_and_runs(db, world):
    assert maintenance.ensure_daily_purge(db, NOW) is not None
    assert maintenance.ensure_daily_purge(db, NOW + dt.timedelta(hours=3)) is None            # same day
    assert maintenance.ensure_daily_purge(db, NOW + days(1)) is not None
    assert db.query(JobRow).filter(JobRow.kind == "purge").count() == 2


def test_worker_schedules_and_runs_the_purge(db, world):
    from chartlane.server.db import make_session_factory
    old = q.enqueue(db, "k", now=NOW - days(60)); q.complete(db, q.claim(db, "w", now=NOW - days(60)), now=NOW - days(59)); db.commit()
    old_id = old.id
    w = Worker(make_session_factory(db.get_bind()), worker_id="t")
    assert w.run_once(now=NOW) is True
    db.expire_all()
    purge = db.query(JobRow).filter(JobRow.kind == "purge").one()
    assert purge.status == "succeeded" and purge.result["jobs"] >= 1
    assert db.get(JobRow, old_id) is None


# ---------------------------------------------------------------- audit trail
def log(jx, **qs):
    q = "&".join("%s=%s" % kv for kv in qs.items())
    return jx.as_("ada").get(S + "/usage-log?" + q).json()


def test_task_and_schedule_changes_are_logged(jx):
    ada, carol = jx.as_("ada"), jx.as_("carol")
    s = ada.post(S + "/schedules", json={"name": "Nightly", "frequency": "daily", "timeOfDay": "05:15"}).json()
    ada.patch("%s/schedules/%d" % (S, s["id"]), json={"enabled": False})
    t = carol.post(S + "/tasks", json={"kind": "subscription", "targetType": "workbook", "targetId": jx.wb["id"], "params": {"view": "Totals", "format": "png"}}).json()
    carol.patch("%s/tasks/%d" % (S, t["id"]), json={"enabled": False})
    carol.post("%s/tasks/%d/run" % (S, t["id"]))
    carol.delete("%s/tasks/%d" % (S, t["id"]))
    ada.delete("%s/schedules/%d" % (S, s["id"]))
    sched = [(e["itemType"], e["detail"].get("change")) for e in log(jx, action="schedule")]
    tasks = [(e["itemType"], e["userName"], e["detail"].get("change")) for e in log(jx, action="task")]
    assert sorted(sched) == [("schedule", "created"), ("schedule", "deleted"), ("schedule", "updated")]
    assert sorted(tasks) == [("task", "carol", "created"), ("task", "carol", "deleted"), ("task", "carol", "run"), ("task", "carol", "updated")]
    assert all(e["detail"].get("name") for e in log(jx, action="task"))


# ---------------------------------------------------------------- extract freshness
def test_datasource_shows_when_its_extract_was_last_refreshed(jx, tmp_path):
    d = "%s/datasources/%d" % (S, jx.ds["id"])
    assert jx.as_("admin").get(d).json()["extract"] is None                              # no extract configured
    content = {"kind": "duckdb", "connection": {"database": jx.wh}, "table": "sales", "extract": {"enabled": True, "mode": "full"}}
    jx.as_("admin").post(S + "/datasources/publish", json={"name": "WH", "projectId": jx.pid, "connectionType": "duckdb", "content": content, "overwrite": True})
    info = jx.as_("admin").get(d).json()["extract"]
    assert info == {"enabled": True, "lastRefreshed": None, "status": None, "rows": None, "mode": "full"}
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, "extract_refresh", "datasource", jx.ds["id"], {"mode": "full"}, owner_id=jx.uid["admin"])
        sch.run_task_now(db, t.id, jx.site_id, now=NOW); db.commit()
    Worker(jx.factory, worker_id="t").run_once(now=NOW)
    info = jx.as_("admin").get(d).json()["extract"]
    assert info["enabled"] is True and info["status"] == "success" and info["rows"] == 2 and info["lastRefreshed"]
    row = [x for x in jx.as_("admin").get(S + "/datasources").json()["items"] if x["id"] == jx.ds["id"]][0]
    assert row["extract"]["lastRefreshed"] == info["lastRefreshed"]


# ---------------------------------------------------------------- underlying data
def u(jx, view="ByRegion"):
    return "%s/workbooks/%d/views/%s/export?format=underlying" % (S, jx.wb["id"], view)


def test_underlying_data_export(jx):
    import csv, io
    jx.grant("workbooks", jx.wb["id"], ("user", jx.uid["carol"], ["Read", "ExportData", "ViewUnderlyingData"]), ("user", jx.uid["erin"], ["Read", "ExportData"]))
    r = jx.as_("carol").get(u(jx))
    assert r.status_code == 200 and "underlying" in r.headers["content-disposition"].lower() and r.headers["content-type"].startswith("text/csv")
    data = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
    assert set(data[0]) == {"Region", "Sales"} and len(data) == 3                         # row level: one line per source row, not aggregated
    by = {row[data[0].index("Region")]: float(row[data[0].index("Sales")]) for row in data[1:]}
    assert by == {"East": 100.0, "West": 250.0}
    assert jx.as_("erin").get(u(jx)).status_code == 403                                   # ExportData is not enough
    assert jx.as_("lee").get(u(jx)).status_code == 404


def test_underlying_data_respects_the_row_cap(jx, monkeypatch):
    jx.grant("workbooks", jx.wb["id"], ("user", jx.uid["carol"], ["Read", "ViewUnderlyingData"]))
    monkeypatch.setenv("CHARTLANE_EXPORT_MAX_ROWS", "1")
    r = jx.as_("carol").get(u(jx))
    assert r.status_code == 200 and len(r.content.decode("utf-8-sig").strip().splitlines()) == 2        # header + 1 row
    assert r.headers.get("x-chartlane-truncated") == "1"


# ---------------------------------------------------------------- robust /api/query
def test_malformed_query_bodies_are_client_errors_not_500(jx):
    c = jx.as_("admin")
    for body in ({"workbook": {}, "sheet": {}}, {"workbook": {"datasources": "x"}, "sheet": {"datasource": 5}},
                 {"workbook": {"datasources": [{"id": "ds1"}]}, "sheet": {"datasource": "no-such-source", "columns": [], "rows": []}},
                 {"workbook": {}, "sheet": {"datasource": "ds_sample_sales", "columns": "nope", "rows": None}}):
        r = c.post("/api/query", json=body)
        assert 400 <= r.status_code < 500, (body, r.status_code, r.text)
        assert "detail" in r.json()
    assert c.post("/api/query", content=b"not json", headers={"Content-Type": "application/json"}).status_code == 422
    assert c.post("/api/query", json=["list"]).status_code == 422


def test_slow_and_unreachable_sources_get_clear_gateway_errors(jx, monkeypatch):
    from chartlane.connectors.base import ConnectorError, QueryCancelled, QueryTimeout
    import chartlane.api.query_runner as runner
    body = {"workbook": {"datasources": [], "calcs": [], "parameters": []}, "sheet": {"datasource": "ds_sample_sales", "columns": [], "rows": []}}
    cases = [(QueryTimeout("Query timed out"), 504, "timed out"), (QueryCancelled("Query was cancelled"), 409, "cancelled"),
             (ConnectorError("connection refused"), 502, "connection refused")]
    for exc, status, text in cases:
        def boom(*a, **k):
            raise exc
        monkeypatch.setattr(runner, "run_sheet", boom)
        r = jx.as_("admin").post("/api/query", json=body)
        detail = r.json()["detail"]
        if status == 502:                                                       # structured since M18 final-20: the technical text is for administrators
            assert detail["code"] == "datasource_unreachable" and text in detail["technical"].lower(), r.text
        else:
            assert r.status_code == status and text in detail.lower(), (status, r.text)
        assert r.status_code == status
