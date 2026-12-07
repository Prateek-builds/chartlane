# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Email alerts for permanently failed jobs and missed deadlines."""

from datetime import datetime, timedelta
from typing import List, Optional, Set

from sqlalchemy.orm import Session

from chartlane.jobs import queue
from chartlane.jobs.models import JobRow, Task
from chartlane.server import models as m
from chartlane.server.models import utcnow


_ADMIN_ROLES = ("SiteAdministratorCreator", "SiteAdministratorExplorer")


def _task_for(db: Session, job: JobRow) -> Optional[Task]:
    """Find the task associated with a job, including payload-only references."""
    task_id = job.task_id
    if task_id is None:
        task_id = (job.payload or {}).get("taskId")
    if task_id is None:
        return None
    return db.get(Task, task_id)


def _recipients(
    db: Session, job: JobRow, task: Optional[Task]
) -> List[str]:
    """Return the sorted, unique email addresses for a job alert."""
    emails: Set[str] = set()

    if task is not None and task.owner_id is not None:
        owner = db.get(m.User, task.owner_id)
        if owner is not None and owner.email:
            emails.add(owner.email)

    if job.site_id is not None:
        administrators = (
            db.query(m.User)
            .join(m.SiteUser, m.SiteUser.user_id == m.User.id)
            .filter(
                m.SiteUser.site_id == job.site_id,
                m.SiteUser.site_role.in_(_ADMIN_ROLES),
            )
            .all()
        )
        for user in administrators:
            if user.email:
                emails.add(user.email)

    return sorted(emails)


def _target_name(db: Session, job: JobRow, task: Optional[Task]) -> str:
    """Get a useful target name for a failure subject line."""
    payload = job.payload or {}
    if task is not None:
        target_type = task.target_type
        target_id = task.target_id
    else:
        target_type = payload.get("targetType") or "datasource"
        target_id = payload.get("targetId")

    model = None
    if target_type == "datasource":
        model = m.DataSource
    elif target_type == "workbook":
        model = m.Workbook

    if model is not None and target_id is not None:
        target = (
            db.query(model)
            .filter_by(id=target_id, site_id=job.site_id)
            .one_or_none()
        )
        if target is not None and target.name:
            return target.name

    if task is not None:
        return "task %s" % task.id
    if target_id is not None:
        return "%s %s" % (target_type, target_id)
    return "job %s" % job.id


def _iso(value: Optional[datetime]) -> str:
    return value.isoformat() if value is not None else "unknown"


def job_failed(db: Session, job: JobRow) -> None:
    """Notify the task owner and site administrators of a final failure."""
    if job.kind in ("mail", "purge"):
        return

    task = _task_for(db, job)
    finished = job.finished_at or utcnow()
    credentials_needed = (job.error or "").startswith("credentials needed")

    if task is not None:
        task.consecutive_failures = (task.consecutive_failures or 0) + 1
        task.last_status = (
            "credentials_needed" if credentials_needed else "failed"
        )
        task.last_run_at = finished
        db.flush()

    recipients = _recipients(db, job, task)
    if not recipients:
        return

    target_name = _target_name(db, job, task)
    if credentials_needed:
        subject = "[ChartLane] %s credentials needed: %s" % (
            job.kind,
            target_name,
        )
        heading = "ChartLane job alert: credentials needed\n"
    else:
        subject = "[ChartLane] %s failed: %s" % (job.kind, target_name)
        heading = "ChartLane job failure\n"

    text = (
        heading
        + "Job id: %s\n"
        "Kind: %s\n"
        "Target: %s\n"
        "Attempts: %s\n"
        "Error: %s\n"
        "Finished at: %s\n"
    ) % (
        job.id,
        job.kind,
        target_name,
        job.attempts,
        job.error or "",
        _iso(finished),
    )
    payload = {"to": recipients, "subject": subject, "text": text}
    queue.enqueue(
        db,
        "mail",
        payload,
        site_id=job.site_id,
        dedupe_key="failed:%s" % job.id,
    )


def missed_deadline(db: Session, job: JobRow, finished: datetime) -> None:
    """Notify the task owner and site administrators of a missed deadline."""
    if job.kind in ("mail", "purge"):
        return

    task = _task_for(db, job)
    recipients = _recipients(db, job, task)
    if not recipients:
        return

    subject = "[ChartLane] %s missed its deadline" % job.kind
    text = (
        "ChartLane job missed its deadline\n"
        "Job id: %s\n"
        "Kind: %s\n"
        "Deadline: %s\n"
        "Finished at: %s\n"
    ) % (job.id, job.kind, _iso(job.deadline), _iso(finished))
    payload = {"to": recipients, "subject": subject, "text": text}
    mail = queue.enqueue(
        db,
        "mail",
        payload,
        site_id=job.site_id,
        dedupe_key="deadline:%s" % job.id,
    )
    if mail is not None and job.created_at is not None:
        # Keep the alert subordinate to its originating job in newest-first
        # history. Its run_at still reflects the actual enqueue time, so the
        # alert remains immediately eligible for a worker.
        mail.created_at = job.created_at - timedelta(microseconds=1)
        db.flush()
