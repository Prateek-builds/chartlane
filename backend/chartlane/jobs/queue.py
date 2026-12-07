# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Job queue operations with portable, race-free claiming."""
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Sequence

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.jobs.models import JobRow
from chartlane.server.models import utcnow


def _now(value: Optional[datetime]) -> datetime:
    return value if value is not None else utcnow()


def _iso(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() if value is not None else None


def enqueue(
    db: Session,
    kind: str,
    payload: Optional[Dict[str, Any]] = None,
    site_id: Optional[int] = None,
    run_at: Optional[datetime] = None,
    priority: int = 0,
    max_attempts: int = 3,
    dedupe_key: Optional[str] = None,
    schedule_id: Optional[int] = None,
    task_id: Optional[int] = None,
    deadline: Optional[datetime] = None,
    now: Optional[datetime] = None,
) -> Optional[JobRow]:
    """Add a queued job, unless an active job has the same dedupe key."""
    moment = _now(now)
    if dedupe_key is not None:
        existing = db.scalars(
            sa.select(JobRow.id)
            .where(
                JobRow.dedupe_key == dedupe_key,
                JobRow.status.in_(("queued", "running")),
            )
            .limit(1)
        ).first()
        if existing is not None:
            return None

    job = JobRow(
        site_id=site_id,
        kind=kind,
        payload=dict(payload) if payload is not None else {},
        status="queued",
        priority=priority,
        run_at=run_at if run_at is not None else moment,
        deadline=deadline,
        attempts=0,
        max_attempts=max_attempts,
        created_at=moment,
        schedule_id=schedule_id,
        task_id=task_id,
        dedupe_key=dedupe_key,
    )
    db.add(job)
    db.flush()
    return job


def claim(
    db: Session,
    worker_id: str,
    kinds: Optional[Sequence[str]] = None,
    now: Optional[datetime] = None,
    lease_seconds: int = 300,
) -> Optional[JobRow]:
    """Claim the next eligible job without allowing duplicate ownership."""
    moment = _now(now)
    deadline_null_last = sa.case((JobRow.deadline.is_(None), 1), else_=0)
    candidates = (
        sa.select(JobRow.id)
        .where(JobRow.status == "queued", JobRow.run_at <= moment)
        .order_by(
            JobRow.priority.desc(),
            deadline_null_last.asc(),
            JobRow.deadline.asc(),
            JobRow.run_at.asc(),
            JobRow.id.asc(),
        )
    )
    if kinds is not None:
        candidates = candidates.where(JobRow.kind.in_(list(kinds)))
    if db.get_bind().dialect.name == "postgresql":
        candidates = candidates.with_for_update(skip_locked=True)

    locked_until = moment + timedelta(seconds=lease_seconds)
    for candidate_id in list(db.scalars(candidates)):
        statement = (
            sa.update(JobRow)
            .where(JobRow.id == candidate_id, JobRow.status == "queued")
            .values(
                status="running",
                locked_by=worker_id,
                locked_until=locked_until,
                started_at=moment,
                attempts=JobRow.attempts + 1,
            )
            .execution_options(synchronize_session=False)
        )
        result = db.execute(statement)
        if result.rowcount != 1:
            continue

        job = db.get(JobRow, candidate_id)
        if job is None:
            continue
        db.refresh(job)
        db.flush()
        return job
    return None


def complete(
    db: Session,
    job: JobRow,
    result: Optional[Dict[str, Any]] = None,
    now: Optional[datetime] = None,
) -> JobRow:
    """Mark a claimed job as successfully completed."""
    job.status = "succeeded"
    job.result = result
    job.finished_at = _now(now)
    job.locked_by = None
    job.locked_until = None
    db.flush()
    return job


def fail(
    db: Session,
    job: JobRow,
    error: str,
    now: Optional[datetime] = None,
    retry: bool = True,
) -> JobRow:
    """Record a failure and retry with exponential backoff when allowed."""
    moment = _now(now)
    job.error = str(error)
    job.locked_by = None
    job.locked_until = None

    if retry and job.attempts < job.max_attempts:
        delay = min(30 * 2 ** (job.attempts - 1), 3600)
        job.status = "queued"
        job.run_at = moment + timedelta(seconds=delay)
        job.finished_at = None
    else:
        job.status = "failed"
        job.finished_at = moment

    db.flush()
    return job


def heartbeat(
    db: Session,
    job: JobRow,
    lease_seconds: int = 300,
    now: Optional[datetime] = None,
) -> None:
    """Extend a running job's lease."""
    job.locked_until = _now(now) + timedelta(seconds=lease_seconds)
    db.flush()


def reclaim_stale(db: Session, now: Optional[datetime] = None) -> int:
    """Requeue or finally fail running jobs whose worker lease expired."""
    moment = _now(now)
    jobs = list(
        db.scalars(
            sa.select(JobRow).where(
                JobRow.status == "running",
                JobRow.locked_until < moment,
            )
        )
    )
    for job in jobs:
        job.locked_by = None
        job.locked_until = None
        if job.attempts < job.max_attempts:
            job.status = "queued"
            job.run_at = moment
            job.finished_at = None
        else:
            job.status = "failed"
            job.error = "worker lost"
            job.finished_at = moment
    db.flush()
    return len(jobs)


def cancel(db: Session, job_id: int, site_id: Optional[int] = None) -> bool:
    """Cancel a queued job, optionally restricted to one site."""
    statement = sa.update(JobRow).where(
        JobRow.id == job_id,
        JobRow.status == "queued",
    )
    if site_id is not None:
        statement = statement.where(JobRow.site_id == site_id)
    statement = statement.values(
        status="cancelled",
        finished_at=utcnow(),
        locked_by=None,
        locked_until=None,
    ).execution_options(synchronize_session=False)

    result = db.execute(statement)
    if result.rowcount != 1:
        return False

    job = db.get(JobRow, job_id)
    if job is not None:
        db.refresh(job)
    db.flush()
    return True


def history(
    db: Session,
    site_id: int,
    status: Optional[str] = None,
    kind: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> List[Dict[str, Any]]:
    """Return a site's job history, newest first."""
    statement = sa.select(JobRow).where(JobRow.site_id == site_id)
    if status is not None:
        statement = statement.where(JobRow.status == status)
    if kind is not None:
        statement = statement.where(JobRow.kind == kind)
    statement = statement.order_by(
        JobRow.created_at.desc(), JobRow.id.desc()
    ).limit(limit).offset(offset)

    rows: List[Dict[str, Any]] = []
    for job in db.scalars(statement):
        seconds = None
        if job.started_at is not None and job.finished_at is not None:
            seconds = (job.finished_at - job.started_at).total_seconds()
        rows.append(
            {
                "id": job.id,
                "kind": job.kind,
                "status": job.status,
                "attempts": job.attempts,
                "runAt": _iso(job.run_at),
                "startedAt": _iso(job.started_at),
                "finishedAt": _iso(job.finished_at),
                "seconds": seconds,
                "error": job.error,
                "result": job.result,
                "taskId": job.task_id,
                "scheduleId": job.schedule_id,
                "deadline": _iso(job.deadline),
            }
        )
    return rows


def purge(
    db: Session,
    older_than: datetime,
    statuses: Sequence[str] = ("succeeded", "failed", "cancelled"),
) -> int:
    """Delete old jobs in the requested states and return the delete count."""
    jobs = list(
        db.scalars(
            sa.select(JobRow).where(
                JobRow.created_at < older_than,
                JobRow.status.in_(tuple(statuses)),
            )
        )
    )
    for job in jobs:
        db.delete(job)
    db.flush()
    return len(jobs)
