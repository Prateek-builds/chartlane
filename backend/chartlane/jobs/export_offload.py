# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Queue and monitor exports that must be rendered by a worker."""

import os
import time
from typing import Any, Dict, Optional

from sqlalchemy.orm import Session, sessionmaker

from chartlane.jobs import queue
from chartlane.jobs.models import ExportResult, JobRow


_DEFAULT_WAIT_SECONDS = 50.0
_TERMINAL_STATUSES = frozenset({"succeeded", "failed", "cancelled"})


def enqueue_export(
    db: Session,
    cur: Any,
    workbook_id: int,
    view: str,
    fmt: str,
) -> JobRow:
    """Queue one high-priority, non-retried export for the current caller."""
    site_id = cur.site.id
    job = queue.enqueue(
        db,
        "export",
        payload={
            "workbookId": workbook_id,
            "view": view,
            "format": fmt,
            "userId": cur.user.id,
            "siteId": site_id,
        },
        site_id=site_id,
        dedupe_key=None,
        max_attempts=1,
        priority=20,
    )
    if job is None:
        # With no dedupe key queue.enqueue always creates a row. Keep this
        # guard so callers never receive an unexplained None if that changes.
        raise RuntimeError("the export job could not be queued")
    db.commit()
    return job


def _factory_for(factory_or_db: Any) -> Any:
    """Return a session factory without reusing the request's session."""
    if isinstance(factory_or_db, Session):
        return sessionmaker(bind=factory_or_db.get_bind())
    return factory_or_db


def _fresh_job(factory: Any, job_id: int) -> Optional[JobRow]:
    """Read a job in a new session and return it detached from that session."""
    with factory() as db:
        job = db.get(JobRow, job_id)
        if job is None:
            return None

        # Touch the values commonly needed by callers before detaching. The
        # remaining column attributes are loaded by Session.get as well.
        job.status
        job.error
        job.result
        db.expunge(job)
        return job


def _configured_wait_seconds(seconds: Optional[float]) -> float:
    if seconds is not None:
        return max(0.0, float(seconds))

    raw = os.environ.get("CHARTLANE_EXPORT_WAIT_SECONDS", "50")
    try:
        configured = float(raw)
    except (TypeError, ValueError):
        configured = _DEFAULT_WAIT_SECONDS
    return max(0.0, configured)


def wait_for_job(
    factory_or_db: Any,
    job_id: int,
    seconds: Optional[float] = None,
    poll: float = 0.25,
) -> JobRow:
    """Wait for an export job using a fresh database session on every poll.

    A terminal job is returned immediately. Otherwise the most recently read
    queued or running job is returned when the wait budget is exhausted.
    """
    factory = _factory_for(factory_or_db)
    wait_seconds = _configured_wait_seconds(seconds)
    poll_seconds = max(0.0, float(poll))
    deadline = time.monotonic() + wait_seconds

    while True:
        job = _fresh_job(factory, job_id)
        if job is None:
            raise LookupError("export job %s no longer exists" % job_id)
        if job.status in _TERMINAL_STATUSES:
            return job

        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return job
        time.sleep(min(poll_seconds, remaining))


def status_dict(
    job: JobRow,
    result: Optional[ExportResult],
) -> Dict[str, Any]:
    """Build the public status representation of an export job."""
    status: Dict[str, Any] = {
        "jobId": job.id,
        "status": job.status,
    }

    filename = result.filename if result is not None else None
    if filename is None and isinstance(job.result, dict):
        filename = job.result.get("filename")
    if filename is not None:
        status["filename"] = filename

    if job.error:
        status["error"] = job.error
    return status


__all__ = ["enqueue_export", "status_dict", "wait_for_job"]
