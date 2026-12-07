# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Schedules enqueue tasks; the worker runs, retries and reports."""
import datetime as dt
import json
import sys

import pytest

from chartlane.jobs import queue as q
from chartlane.jobs import scheduler as sch
from chartlane.jobs.handlers import PermanentFailure
from chartlane.jobs.models import JobRow, Schedule, Task
from chartlane.jobs.worker import Worker, main
from chartlane.server import models as m
from chartlane.server.db import make_session_factory

T0 = dt.datetime(2026, 11, 22, 4, 0, 0)


def sec(n):
    return dt.timedelta(seconds=n)


def setup(db, world, **kw):
    s = sch.create_schedule(db, world.site.id, kw.pop("name", "Daily 05:15"), "daily", time_of_day="05:15", deadline_utc="06:50", now=T0, **kw)
    t = sch.add_task(db, world.site.id, "extract_refresh", "datasource", 7, {"mode": "full"}, owner_id=world.carol.id, schedule_id=s.id)
    return s, t


def test_create_schedule_sets_next_run_and_validates(db, world):
    s = sch.create_schedule(db, world.site.id, "Nightly", "daily", timezone="Asia/Kolkata", time_of_day="06:00", now=T0)
    assert s.next_run_at == dt.datetime(2026, 11, 23, 0, 30)          # 06:00 in Kolkata, the next one after 09:30 local
    assert s.enabled is True and s.timezone == "Asia/Kolkata"
    with pytest.raises(ValueError):
        sch.create_schedule(db, world.site.id, "Bad", "weekly", now=T0)
    with pytest.raises(Exception):
        sch.create_schedule(db, world.site.id, "Nightly", "daily", now=T0)       # name unique per site


def test_tick_enqueues_due_tasks_once_and_advances(db, world):
    s, t = setup(db, world)
    assert s.next_run_at == dt.datetime(2026, 11, 22, 5, 15)
    assert sch.tick(db, now=T0) == 0                                     # not due yet
    assert sch.tick(db, now=dt.datetime(2026, 11, 22, 5, 16)) == 1
    assert sch.tick(db, now=dt.datetime(2026, 11, 22, 5, 17)) == 0       # already advanced
    job = db.query(JobRow).one()
    assert job.kind == "extract_refresh" and job.site_id == world.site.id and job.task_id == t.id and job.schedule_id == s.id
    assert job.payload["taskId"] == t.id and job.payload["targetType"] == "datasource" and job.payload["targetId"] == 7 and job.payload["params"] == {"mode": "full"}
    assert job.payload["scheduledFor"].startswith("2026-11-22T05:15")
    assert job.deadline == dt.datetime(2026, 11, 22, 6, 50) and job.priority == 10
    assert s.next_run_at == dt.datetime(2026, 11, 23, 5, 15) and s.last_run_at == dt.datetime(2026, 11, 22, 5, 16)


def test_tick_catches_up_once_after_an_outage(db, world):
    s, t = setup(db, world)
    assert sch.tick(db, now=dt.datetime(2026, 11, 26, 9, 0)) == 1       # four missed days: one catch-up run
    assert s.next_run_at == dt.datetime(2026, 11, 27, 5, 15)


def test_disabled_schedule_and_task_are_skipped(db, world):
    s, t = setup(db, world)
    t.enabled = False; db.flush()
    assert sch.tick(db, now=dt.datetime(2026, 11, 22, 6, 0)) == 0
    t.enabled = True; s.enabled = False; db.flush()
    assert sch.tick(db, now=dt.datetime(2026, 11, 23, 6, 0)) == 0
    assert db.query(JobRow).count() == 0


def test_two_tasks_one_schedule_and_other_priorities(db, world):
    s, t = setup(db, world)
    sch.add_task(db, world.site.id, "subscription", "workbook", 3, {"format": "pdf"}, owner_id=world.vic.id, schedule_id=s.id)
    assert sch.tick(db, now=dt.datetime(2026, 11, 22, 5, 20)) == 2
    prio = {j.kind: j.priority for j in db.query(JobRow)}
    assert prio["extract_refresh"] > prio["subscription"]


def test_run_task_now(db, world):
    s, t = setup(db, world)
    j = sch.run_task_now(db, t.id, world.site.id, now=T0)
    assert j.kind == "extract_refresh" and j.task_id == t.id and j.run_at == T0
    assert sch.run_task_now(db, t.id, world.other.id, now=T0) is None      # other site


# ---------------------------------------------------------------- worker
def worker_for(db, handlers, **kw):
    factory = make_session_factory(db.get_bind())
    return Worker(factory, worker_id="test-worker", handlers=handlers, **kw)


def test_run_once_runs_handler_and_records_result(db, world):
    q.enqueue(db, "echo", {"v": 41}, site_id=world.site.id, now=T0); db.commit()
    w = worker_for(db, {"echo": lambda session, job: {"v": job.payload["v"] + 1}})
    assert w.run_once(now=T0) is True
    db.expire_all()
    j = db.query(JobRow).one()
    assert j.status == "succeeded" and j.result == {"v": 42} and j.locked_by is None
    assert w.run_once(now=T0) is False


def test_failures_retry_then_report_once(db, world):
    q.enqueue(db, "boom", site_id=world.site.id, max_attempts=2, now=T0); db.commit()
    finals = []
    def boom(session, job):
        raise RuntimeError("kaput")
    w = worker_for(db, {"boom": boom}, on_final_failure=lambda session, job: finals.append(job.id))
    assert w.run_once(now=T0) is True
    db.expire_all(); j = db.query(JobRow).one()
    assert j.status == "queued" and "kaput" in j.error and finals == []
    assert w.run_once(now=T0 + sec(10)) is False                          # backoff not over
    assert w.run_once(now=T0 + sec(31)) is True
    db.expire_all(); j = db.query(JobRow).one()
    assert j.status == "failed" and finals == [j.id]


def test_permanent_failure_and_unknown_kind_do_not_retry(db, world):
    q.enqueue(db, "perm", site_id=world.site.id, now=T0); q.enqueue(db, "nobody-handles-this", site_id=world.site.id, now=T0); db.commit()
    finals = []
    def perm(session, job):
        raise PermanentFailure("no such data source")
    w = worker_for(db, {"perm": perm}, on_final_failure=lambda session, job: finals.append(job.kind))
    w.run_once(now=T0); w.run_once(now=T0)
    db.expire_all()
    rows = {j.kind: j for j in db.query(JobRow)}
    assert rows["perm"].status == "failed" and rows["perm"].attempts == 1 and "no such data source" in rows["perm"].error
    assert rows["nobody-handles-this"].status == "failed" and "unknown job kind" in rows["nobody-handles-this"].error.lower()
    assert sorted(finals) == ["nobody-handles-this", "perm"]


def test_worker_ticks_the_scheduler_and_runs_the_job(db, world):
    s, t = setup(db, world); db.commit()
    seen = []
    w = worker_for(db, {"extract_refresh": lambda session, job: seen.append(job.payload["targetId"]) or {"ok": True}})
    assert w.run_once(now=dt.datetime(2026, 11, 22, 5, 16)) is True
    assert seen == [7]


def test_worker_reclaims_jobs_of_a_dead_worker(db, world):
    q.enqueue(db, "echo", now=T0); db.commit()
    q.claim(db, "dead-worker", now=T0, lease_seconds=60); db.commit()
    w = worker_for(db, {"echo": lambda session, job: {"ok": 1}})
    assert w.run_once(now=T0 + sec(30)) is False                         # lease still valid
    assert w.run_once(now=T0 + sec(120)) is True
    db.expire_all()
    assert db.query(JobRow).one().status == "succeeded"


def test_handler_exceptions_do_not_leave_the_session_broken(db, world):
    q.enqueue(db, "bad-db", site_id=world.site.id, now=T0); q.enqueue(db, "echo", site_id=world.site.id, now=T0); db.commit()
    def bad(session, job):
        session.add(m.Site(name="x", content_url="default"))                 # violates the unique constraint on flush
        session.flush()
    w = worker_for(db, {"bad-db": bad, "echo": lambda session, job: {"ok": 1}})
    w.run_once(now=T0); w.run_once(now=T0)
    db.expire_all()
    assert {j.kind: j.status for j in db.query(JobRow)} == {"bad-db": "queued", "echo": "succeeded"}


def test_main_once_exits_cleanly(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("CHARTLANE_DB_URL", "sqlite:///%s" % (tmp_path / "w.db")); monkeypatch.setenv("CHARTLANE_SECRET", "w" * 48)
    from chartlane.server import bootstrap
    bootstrap.reset_factories()
    try:
        assert main(["--once", "--worker-id", "t1"]) in (0, None)
    finally:
        bootstrap.reset_factories()
