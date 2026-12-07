# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Job queue: enqueue, claim, retry, lease, history."""
import datetime as dt
import threading

import pytest
from sqlalchemy.orm import Session

from chartlane.jobs import queue as q
from chartlane.jobs.models import JobRow
from chartlane.server import models as m
from chartlane.server.db import init_db, make_engine

T0 = dt.datetime(2026, 11, 22, 5, 0, 0)


def sec(n):
    return dt.timedelta(seconds=n)


def test_enqueue_defaults(db):
    j = q.enqueue(db, "extract_refresh", {"x": 1}, now=T0)
    assert j.status == "queued" and j.kind == "extract_refresh" and j.payload == {"x": 1} and j.attempts == 0 and j.max_attempts == 3
    assert j.run_at == T0 and j.priority == 0 and j.locked_by is None


def test_claim_order_priority_deadline_run_at(db):
    a = q.enqueue(db, "k", {"n": "a"}, now=T0)
    b = q.enqueue(db, "k", {"n": "b"}, priority=10, now=T0)
    c = q.enqueue(db, "k", {"n": "c"}, priority=10, deadline=T0 + sec(3600), now=T0)
    d = q.enqueue(db, "k", {"n": "d"}, priority=10, deadline=T0 + sec(60), now=T0)
    order = []
    for _ in range(4):
        job = q.claim(db, "w1", now=T0)
        order.append(job.payload["n"])
        q.complete(db, job, now=T0)
    assert order == ["d", "c", "b", "a"]
    assert q.claim(db, "w1", now=T0) is None


def test_claim_respects_run_at_and_kinds(db):
    q.enqueue(db, "later", run_at=T0 + sec(100), now=T0)
    q.enqueue(db, "mail", now=T0)
    assert q.claim(db, "w", kinds=["extract_refresh"], now=T0) is None
    assert q.claim(db, "w", now=T0).kind == "mail"
    assert q.claim(db, "w", now=T0) is None
    assert q.claim(db, "w", now=T0 + sec(101)).kind == "later"


def test_claim_marks_running_with_lease(db):
    q.enqueue(db, "k", now=T0)
    j = q.claim(db, "worker-1", now=T0, lease_seconds=60)
    assert j.status == "running" and j.locked_by == "worker-1" and j.locked_until == T0 + sec(60) and j.attempts == 1 and j.started_at == T0


def test_dedupe_blocks_only_active_rows(db):
    a = q.enqueue(db, "k", dedupe_key="x", now=T0)
    assert q.enqueue(db, "k", dedupe_key="x", now=T0) is None
    job = q.claim(db, "w", now=T0)
    assert q.enqueue(db, "k", dedupe_key="x", now=T0) is None          # running still blocks
    q.complete(db, job, {"ok": True}, now=T0)
    assert q.enqueue(db, "k", dedupe_key="x", now=T0) is not None      # finished rows do not
    assert q.enqueue(db, "k", dedupe_key="y", now=T0) is not None
    assert q.enqueue(db, "k", now=T0) is not None and q.enqueue(db, "k", now=T0) is not None   # no key, no dedupe


def test_complete_records_result(db):
    q.enqueue(db, "k", now=T0)
    j = q.claim(db, "w", now=T0)
    q.complete(db, j, {"rows": 5}, now=T0 + sec(7))
    assert j.status == "succeeded" and j.result == {"rows": 5} and j.finished_at == T0 + sec(7) and j.locked_by is None and j.locked_until is None


def test_fail_retries_with_backoff_then_gives_up(db):
    q.enqueue(db, "k", max_attempts=3, now=T0)
    j = q.claim(db, "w", now=T0)
    q.fail(db, j, "boom 1", now=T0)
    assert j.status == "queued" and j.run_at == T0 + sec(30) and j.error == "boom 1" and j.locked_by is None
    assert q.claim(db, "w", now=T0 + sec(29)) is None
    j = q.claim(db, "w", now=T0 + sec(30))
    assert j.attempts == 2
    q.fail(db, j, "boom 2", now=T0 + sec(30))
    assert j.status == "queued" and j.run_at == T0 + sec(30) + sec(60)
    j = q.claim(db, "w", now=T0 + sec(100))
    assert j.attempts == 3
    q.fail(db, j, "boom 3", now=T0 + sec(100))
    assert j.status == "failed" and j.error == "boom 3" and j.finished_at == T0 + sec(100)
    assert q.claim(db, "w", now=T0 + sec(10000)) is None


def test_fail_without_retry_and_backoff_cap(db):
    q.enqueue(db, "k", max_attempts=20, now=T0)
    j = q.claim(db, "w", now=T0)
    q.fail(db, j, "permanent", now=T0, retry=False)
    assert j.status == "failed"
    q.enqueue(db, "k", max_attempts=20, now=T0)
    j2 = q.claim(db, "w", now=T0)
    j2.attempts = 12
    q.fail(db, j2, "x", now=T0)
    assert j2.run_at == T0 + sec(3600)


def test_heartbeat_extends_lease(db):
    q.enqueue(db, "k", now=T0)
    j = q.claim(db, "w", now=T0, lease_seconds=60)
    q.heartbeat(db, j, lease_seconds=600, now=T0 + sec(30))
    assert j.locked_until == T0 + sec(630)


def test_reclaim_stale(db):
    q.enqueue(db, "k", max_attempts=2, now=T0)
    j = q.claim(db, "w", now=T0, lease_seconds=60)
    assert q.reclaim_stale(db, now=T0 + sec(30)) == 0
    assert q.reclaim_stale(db, now=T0 + sec(61)) == 1
    assert j.status == "queued" and j.locked_by is None
    j = q.claim(db, "w2", now=T0 + sec(62), lease_seconds=60)
    assert q.reclaim_stale(db, now=T0 + sec(200)) == 1
    assert j.status == "failed" and "worker lost" in j.error                 # attempts exhausted


def test_cancel_only_queued_and_site_scoped(db, world):
    j = q.enqueue(db, "k", site_id=world.site.id, now=T0)
    assert q.cancel(db, j.id, site_id=world.other.id) is False
    assert q.cancel(db, j.id, site_id=world.site.id) is True and j.status == "cancelled"
    r = q.enqueue(db, "k", site_id=world.site.id, now=T0)
    q.claim(db, "w", now=T0)
    assert q.cancel(db, r.id) is False


def test_history_filters_and_shape(db, world):
    s = world.site.id
    a = q.enqueue(db, "extract_refresh", site_id=s, now=T0)
    b = q.enqueue(db, "mail", site_id=s, now=T0 + sec(1))
    q.enqueue(db, "mail", site_id=world.other.id, now=T0)
    ja = q.claim(db, "w", kinds=["extract_refresh"], now=T0)
    q.complete(db, ja, {"rows": 3}, now=T0 + sec(5))
    rows = q.history(db, s)
    assert [r["id"] for r in rows] == [b.id, a.id]
    done = [r for r in rows if r["id"] == a.id][0]
    assert done["status"] == "succeeded" and done["seconds"] == 5 and done["result"] == {"rows": 3} and done["kind"] == "extract_refresh"
    for k in ["id", "kind", "status", "attempts", "runAt", "startedAt", "finishedAt", "seconds", "error", "result", "taskId", "scheduleId", "deadline"]:
        assert k in done
    assert [r["id"] for r in q.history(db, s, status="queued")] == [b.id]
    assert [r["id"] for r in q.history(db, s, kind="extract_refresh")] == [a.id]
    assert len(q.history(db, s, limit=1)) == 1 and q.history(db, s, limit=1, offset=1)[0]["id"] == a.id


def test_purge(db):
    old = q.enqueue(db, "k", now=T0)
    q.complete(db, q.claim(db, "w", now=T0), now=T0)
    q.enqueue(db, "k", now=T0 + sec(10 ** 6))
    keep = q.enqueue(db, "k", now=T0)
    assert q.purge(db, older_than=T0 + sec(5)) == 1
    assert db.get(JobRow, old.id) is None and db.get(JobRow, keep.id) is not None


def test_two_workers_never_get_the_same_job(tmp_path):
    engine = make_engine("sqlite:///%s" % (tmp_path / "q.db"))
    init_db(engine)
    with Session(engine) as s:
        for i in range(30):
            q.enqueue(s, "k", {"i": i}, now=T0)
        s.commit()
    claimed, errors = [], []

    def work(name):
        try:
            with Session(engine) as s:
                while True:
                    job = q.claim(s, name, now=T0)
                    if job is None:
                        break
                    claimed.append(job.id)
                    s.commit()
        except Exception as exc:                      # pragma: no cover
            errors.append(exc)

    threads = [threading.Thread(target=work, args=("w%d" % i,)) for i in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors, errors
    assert sorted(claimed) == sorted(set(claimed)) and len(claimed) == 30
