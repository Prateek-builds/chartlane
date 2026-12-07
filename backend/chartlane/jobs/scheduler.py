# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Schedule management and enqueueing of scheduled or on-demand tasks."""
from datetime import datetime
from typing import Any, Dict, Iterable, Optional

import sqlalchemy as sa
from sqlalchemy.orm import Session

from chartlane.jobs.models import JobRow, Schedule, Task
from chartlane.jobs.queue import enqueue
from chartlane.jobs.schedule import deadline_for, next_run, validate_schedule
from chartlane.server.models import utcnow


def _now(value: Optional[datetime]) -> datetime:
    return value if value is not None else utcnow()


def _priority(kind: str) -> int:
    return 10 if kind == "extract_refresh" else 0


def _next_run_for_schedule(schedule: Schedule, after: datetime) -> datetime:
    return next_run(
        frequency=schedule.frequency,
        after=after,
        tz=schedule.timezone,
        time_of_day=schedule.time_of_day,
        minute=schedule.minute,
        interval_hours=schedule.interval_hours,
        weekdays=schedule.weekdays,
        day_of_month=schedule.day_of_month,
    )


def _task_payload(
    task: Task, scheduled_for: Optional[datetime] = None
) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "taskId": task.id,
        "targetType": task.target_type,
        "targetId": task.target_id,
        "params": dict(task.params or {}),
    }
    if scheduled_for is not None:
        payload["scheduledFor"] = scheduled_for.isoformat()
    return payload


def create_schedule(
    db: Session,
    site_id: int,
    name: str,
    frequency: str,
    timezone: str = "UTC",
    time_of_day: str = "00:00",
    minute: int = 0,
    interval_hours: int = 1,
    weekdays: Optional[Iterable[int]] = None,
    day_of_month: int = 1,
    deadline_utc: Optional[str] = None,
    enabled: bool = True,
    created_by: Optional[int] = None,
    now: Optional[datetime] = None,
) -> Schedule:
    """Validate and persist a schedule, calculating its first run in UTC."""
    # Materialize valid iterables once so validation and next_run see the same
    # weekdays. Invalid values are left for validate_schedule to reject with
    # its documented ValueError.
    days: Any = weekdays
    if weekdays is not None and not isinstance(weekdays, (str, bytes)):
        try:
            days = list(weekdays)
        except TypeError:
            pass

    validate_schedule(
        frequency=frequency,
        timezone=timezone,
        time_of_day=time_of_day,
        minute=minute,
        interval_hours=interval_hours,
        weekdays=days,
        day_of_month=day_of_month,
        deadline_utc=deadline_utc,
    )
    moment = _now(now)
    first_run = next_run(
        frequency=frequency,
        after=moment,
        tz=timezone,
        time_of_day=time_of_day,
        minute=minute,
        interval_hours=interval_hours,
        weekdays=days,
        day_of_month=day_of_month,
    )
    schedule = Schedule(
        site_id=site_id,
        name=name,
        frequency=frequency,
        timezone=timezone,
        time_of_day=time_of_day,
        minute=minute,
        interval_hours=interval_hours,
        weekdays=list(days) if days is not None else [],
        day_of_month=day_of_month,
        deadline_utc=deadline_utc,
        enabled=enabled,
        next_run_at=first_run,
        created_by=created_by,
        created_at=moment,
    )
    db.add(schedule)
    # In particular, do not catch IntegrityError: callers rely on the database
    # enforcing the per-site schedule-name uniqueness constraint.
    db.flush()
    return schedule


def add_task(
    db: Session,
    site_id: int,
    kind: str,
    target_type: str,
    target_id: int,
    params: Optional[Dict[str, Any]] = None,
    owner_id: Optional[int] = None,
    schedule_id: Optional[int] = None,
    enabled: bool = True,
) -> Task:
    """Create a task, optionally attaching it to a schedule."""
    task = Task(
        site_id=site_id,
        schedule_id=schedule_id,
        kind=kind,
        target_type=target_type,
        target_id=target_id,
        params=dict(params) if params is not None else {},
        owner_id=owner_id,
        enabled=enabled,
    )
    db.add(task)
    db.flush()
    return task


def tick(db: Session, now: Optional[datetime] = None) -> int:
    """Enqueue one catch-up run per task for every schedule that is due."""
    moment = _now(now)
    schedules = list(
        db.scalars(
            sa.select(Schedule)
            .where(
                Schedule.enabled.is_(True),
                Schedule.next_run_at.is_not(None),
                Schedule.next_run_at <= moment,
            )
            .order_by(Schedule.id.asc())
        )
    )

    enqueued = 0
    for schedule in schedules:
        scheduled_for = schedule.next_run_at
        if scheduled_for is None:
            continue

        scheduled_for_iso = scheduled_for.isoformat()
        deadline = deadline_for(scheduled_for, schedule.deadline_utc)
        tasks = list(
            db.scalars(
                sa.select(Task)
                .where(
                    Task.schedule_id == schedule.id,
                    Task.enabled.is_(True),
                )
                .order_by(Task.id.asc())
            )
        )
        for task in tasks:
            job = enqueue(
                db,
                kind=task.kind,
                payload=_task_payload(task, scheduled_for),
                site_id=schedule.site_id,
                run_at=moment,
                priority=_priority(task.kind),
                dedupe_key="task:%d:%s" % (task.id, scheduled_for_iso),
                schedule_id=schedule.id,
                task_id=task.id,
                deadline=deadline,
                now=moment,
            )
            if job is not None:
                enqueued += 1

        schedule.last_run_at = moment
        # Advancing from the current tick, rather than repeatedly from the old
        # slot, collapses any outage into the single catch-up run above.
        schedule.next_run_at = _next_run_for_schedule(
            schedule, max(moment, scheduled_for)
        )

    db.flush()
    return enqueued


def run_task_now(
    db: Session,
    task_id: int,
    site_id: int,
    now: Optional[datetime] = None,
) -> Optional[JobRow]:
    """Enqueue an immediate, non-deduplicated run of a site's task."""
    task = db.get(Task, task_id)
    if task is None or task.site_id != site_id:
        return None

    moment = _now(now)
    return enqueue(
        db,
        kind=task.kind,
        payload=_task_payload(task),
        site_id=site_id,
        run_at=moment,
        priority=_priority(task.kind),
        dedupe_key=None,
        schedule_id=task.schedule_id,
        task_id=task.id,
        now=moment,
    )
