# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The Server Status page data: administrators only; health, jobs, workers, process, content counts."""
import datetime as dt

from chartlane.jobs import queue
from chartlane.jobs.models import JobRow

from .conftest import Api  # noqa: F401

S = "/api/server"


def test_only_administrators_see_the_status(api):
    for who in ("carol", "pat", "vic"):
        assert api.as_(who).get(S + "/admin/status").status_code == 403
    assert api.anon().get(S + "/admin/status").status_code == 401
    assert api.as_("ada").get(S + "/admin/status").status_code == 200
    assert api.as_("admin").get(S + "/admin/status").status_code == 200


def test_status_reports_health_process_content_and_jobs(api):
    now = dt.datetime.utcnow()
    with api.factory() as db:
        queue.enqueue(db, "mail", {"to": ["a@example.org"], "subject": "s", "text": "t"}, site_id=api.site_id, run_at=now - dt.timedelta(minutes=30))
        done = queue.enqueue(db, "purge", {}, site_id=api.site_id)
        failed = queue.enqueue(db, "mail", {"to": []}, site_id=api.site_id)
        db.flush()
        done.status, done.finished_at = "succeeded", now
        failed.status, failed.finished_at, failed.error = "failed", now, "SMTP is not configured"
        running = queue.enqueue(db, "extract_refresh", {}, site_id=api.site_id)
        running.status, running.locked_by, running.locked_until = "running", "worker-7", now + dt.timedelta(seconds=60)
        db.commit()
    body = api.as_("ada").get(S + "/admin/status").json()
    assert body["health"]["database"] == "ok" and body["health"]["databaseKind"] == "sqlite" and body["health"]["draining"] is False
    assert body["process"]["pid"] > 0 and body["process"]["uptimeSeconds"] >= 0 and body["process"]["threads"] >= 1 and body["process"]["maxRssMb"] > 0
    assert body["content"]["users"] >= 7 and body["content"]["groups"] >= 2 and body["content"]["schedules"] == 4      # the seeded defaults
    jobs = body["jobs"]
    assert jobs["counts"]["queued"] >= 1 and jobs["counts"]["running"] == 1 and jobs["counts"]["succeeded"] == 1 and jobs["counts"]["failed"] == 1
    assert jobs["last24h"] == {"succeeded": 1, "failed": 1} and jobs["overdue"] >= 1 and jobs["oldestQueuedAgeSeconds"] >= 1700
    assert jobs["runningByKind"] == {"extract_refresh": 1}
    assert jobs["recentFailures"][0]["error"] == "SMTP is not configured"
    assert body["workers"]["active"] == [{"id": "worker-7", "runningJobs": 1, "leaseUntil": body["workers"]["active"][0]["leaseUntil"], "leaseExpired": False}]
    assert "passwordHash" not in str(body) and "secret" not in str(body).lower()
