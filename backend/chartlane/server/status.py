# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Server status for administrators: health, jobs, workers, process and content counts."""
import os
import platform
import resource
import sys
import threading
import time
from datetime import timedelta
from pathlib import Path
from typing import Any, Dict

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.jobs.models import JobRow, Schedule, Task
from chartlane.ops import state
from chartlane.server import models as m
from chartlane.server.capabilities import is_admin
from chartlane.server.errors import Forbidden
from chartlane.server.models import utcnow

_STARTED = time.time()


def _max_rss_mb() -> float:
    usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # Linux reports kilobytes, macOS bytes
    return round(usage / (1024 * 1024 if sys.platform == "darwin" else 1024), 1)


def _health(db: Session) -> Dict[str, Any]:
    database = "ok"
    try:
        db.execute(sa.text("SELECT 1"))
    except Exception as exc:                       # never echo the exception text: it can carry the database URL
        database = type(exc).__name__
    shot = Path(__file__).resolve().parents[3] / "frontend" / "src" / "server" / "render" / "shot.mjs"
    try:
        from chartlane.importer import hyper

        hyper_ok = bool(hyper.available())
    except Exception:
        hyper_ok = False
    return {
        "database": database,
        "databaseKind": db.get_bind().dialect.name,
        "draining": bool(state.draining),
        "smtpConfigured": bool(os.environ.get("CHARTLANE_SMTP_HOST")),
        "renderAvailable": shot.exists(),
        "thumbnails": bool(os.environ.get("CHARTLANE_THUMBNAILS")),
        "hyper": hyper_ok,
    }


def _jobs(db: Session, site_id: int) -> Dict[str, Any]:
    now = utcnow()
    day_ago = now - timedelta(hours=24)
    base = db.query(JobRow).filter((JobRow.site_id == site_id) | (JobRow.site_id.is_(None)))
    counts = {status: 0 for status in ("queued", "running", "succeeded", "failed", "cancelled")}
    for status, n in base.with_entities(JobRow.status, sa.func.count(JobRow.id)).group_by(JobRow.status).all():
        counts[status] = n
    last_day = {"succeeded": 0, "failed": 0}
    for status, n in (
        base.filter(JobRow.finished_at >= day_ago).with_entities(JobRow.status, sa.func.count(JobRow.id)).group_by(JobRow.status).all()
    ):
        if status in last_day:
            last_day[status] = n
    oldest = base.filter(JobRow.status == "queued").with_entities(sa.func.min(JobRow.run_at)).scalar()
    overdue = base.filter(JobRow.status == "queued", JobRow.run_at < now - timedelta(minutes=5)).count()
    by_kind = {
        kind: n
        for kind, n in base.filter(JobRow.status == "running").with_entities(JobRow.kind, sa.func.count(JobRow.id)).group_by(JobRow.kind).all()
    }
    failures = (
        base.filter(JobRow.status == "failed").order_by(JobRow.finished_at.desc(), JobRow.id.desc()).limit(10).all()
    )
    return {
        "counts": counts,
        "last24h": last_day,
        "oldestQueuedAgeSeconds": int((now - oldest).total_seconds()) if oldest is not None else None,
        "overdue": overdue,
        "runningByKind": by_kind,
        "recentFailures": [
            {"id": j.id, "kind": j.kind, "error": (j.error or "")[:300], "finishedAt": j.finished_at.isoformat() if j.finished_at else None}
            for j in failures
        ],
    }


def _workers(db: Session) -> Dict[str, Any]:
    now = utcnow()
    rows = (
        db.query(JobRow.locked_by, sa.func.count(JobRow.id), sa.func.max(JobRow.locked_until))
        .filter(JobRow.status == "running", JobRow.locked_by.isnot(None))
        .group_by(JobRow.locked_by)
        .all()
    )
    active = [
        {"id": worker, "runningJobs": n, "leaseUntil": until.isoformat() if until else None, "leaseExpired": bool(until and until < now)}
        for worker, n, until in rows
    ]
    last = db.query(sa.func.max(JobRow.finished_at)).scalar()
    return {"active": active, "lastJobFinishedAt": last.isoformat() if last else None}


def server_status(db: Session, cur: Any) -> Dict[str, Any]:
    if not is_admin(cur.principal.site_role):
        raise Forbidden("Administrator required")
    site_id = cur.site.id
    return {
        "generatedAt": utcnow().isoformat(),
        "health": _health(db),
        "process": {
            "pid": os.getpid(),
            "python": platform.python_version(),
            "platform": platform.platform(terse=True),
            "uptimeSeconds": int(time.time() - _STARTED),
            "maxRssMb": _max_rss_mb(),
            "threads": threading.active_count(),
            "cpuCount": os.cpu_count(),
            "loadAverage": [round(x, 2) for x in os.getloadavg()] if hasattr(os, "getloadavg") else None,
        },
        "jobs": _jobs(db, site_id),
        "workers": _workers(db),
        "content": {
            "users": db.query(m.SiteUser).filter(m.SiteUser.site_id == site_id).count(),
            "groups": db.query(m.Group).filter(m.Group.site_id == site_id).count(),
            "workbooks": db.query(m.Workbook).filter(m.Workbook.site_id == site_id).count(),
            "datasources": db.query(m.DataSource).filter(m.DataSource.site_id == site_id).count(),
            "schedules": db.query(Schedule).filter(Schedule.site_id == site_id).count(),
            "tasks": db.query(Task).filter(Task.site_id == site_id).count(),
        },
    }
