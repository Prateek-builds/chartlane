# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Service-layer operations for the Jobs API schedule endpoints."""
from typing import Any, Dict, List, Mapping, Optional

from sqlalchemy.orm import Session

from chartlane.jobs import audit
from chartlane.jobs import schedule as schedule_math
from chartlane.jobs import scheduler
from chartlane.jobs.models import Schedule, Task
from chartlane.server import capabilities
from chartlane.server.errors import BadInput, Conflict, Forbidden, NotFound
from chartlane.server.models import utcnow


_INPUT_TO_COLUMN = {
    "name": "name",
    "frequency": "frequency",
    "timezone": "timezone",
    "timeOfDay": "time_of_day",
    "minute": "minute",
    "intervalHours": "interval_hours",
    "weekdays": "weekdays",
    "dayOfMonth": "day_of_month",
    "deadlineUtc": "deadline_utc",
    "enabled": "enabled",
}

_TIMING_COLUMNS = (
    "frequency",
    "timezone",
    "time_of_day",
    "minute",
    "interval_hours",
    "weekdays",
    "day_of_month",
)


def _iso(value: Any) -> Optional[str]:
    return value.isoformat() if value is not None else None


def _require_admin(cur: Any) -> None:
    if not capabilities.is_admin(cur.principal.site_role):
        raise Forbidden("site administrator required")


def _require_body(body: Any) -> Mapping[str, Any]:
    if not isinstance(body, Mapping):
        raise BadInput("request body must be an object")
    return body


def _schedule_name(value: Any) -> str:
    if not isinstance(value, str) or not value:
        raise BadInput("invalid schedule name")
    return value


def _schedule_enabled(value: Any) -> bool:
    if not isinstance(value, bool):
        raise BadInput("enabled must be a boolean")
    return value


def _check_duplicate_name(
    db: Session,
    site_id: int,
    name: str,
    exclude_id: Optional[int] = None,
) -> None:
    query = db.query(Schedule.id).filter(
        Schedule.site_id == site_id,
        Schedule.name == name,
    )
    if exclude_id is not None:
        query = query.filter(Schedule.id != exclude_id)
    if query.first() is not None:
        raise Conflict("schedule name already exists")


def _site_schedule(db: Session, cur: Any, schedule_id: int) -> Schedule:
    schedule = db.get(Schedule, schedule_id)
    if schedule is None or schedule.site_id != cur.site.id:
        raise NotFound("schedule not found")
    return schedule


def schedule_dict(db: Session, schedule: Schedule) -> dict:
    """Serialize a schedule, including the number of tasks attached to it."""
    task_count = (
        db.query(Task)
        .filter(Task.schedule_id == schedule.id)
        .count()
    )
    return {
        "id": schedule.id,
        "name": schedule.name,
        "frequency": schedule.frequency,
        "timezone": schedule.timezone,
        "timeOfDay": schedule.time_of_day,
        "minute": schedule.minute,
        "intervalHours": schedule.interval_hours,
        "weekdays": list(schedule.weekdays or []),
        "dayOfMonth": schedule.day_of_month,
        "deadlineUtc": schedule.deadline_utc,
        "enabled": bool(schedule.enabled),
        "nextRunAt": _iso(schedule.next_run_at),
        "lastRunAt": _iso(schedule.last_run_at),
        "taskCount": task_count,
    }


def list_schedules(db: Session, cur: Any) -> List[Dict[str, Any]]:
    """List every schedule in the caller's site."""
    schedules = (
        db.query(Schedule)
        .filter(Schedule.site_id == cur.site.id)
        .order_by(Schedule.id.asc())
        .all()
    )
    return [schedule_dict(db, schedule) for schedule in schedules]


def create_schedule_api(
    db: Session, cur: Any, body: Mapping[str, Any]
) -> Dict[str, Any]:
    """Create a schedule for a site administrator."""
    _require_admin(cur)
    body = _require_body(body)

    name = _schedule_name(body.get("name"))
    enabled = _schedule_enabled(body.get("enabled", True))
    _check_duplicate_name(db, cur.site.id, name)

    try:
        schedule = scheduler.create_schedule(
            db,
            site_id=cur.site.id,
            name=name,
            frequency=body.get("frequency"),
            timezone=body.get("timezone", "UTC"),
            time_of_day=body.get("timeOfDay", "00:00"),
            minute=body.get("minute", 0),
            interval_hours=body.get("intervalHours", 1),
            weekdays=body.get("weekdays"),
            day_of_month=body.get("dayOfMonth", 1),
            deadline_utc=body.get("deadlineUtc"),
            enabled=enabled,
            created_by=cur.user.id,
        )
    except ValueError as exc:
        raise BadInput(str(exc)) from None

    db.flush()
    audit.log_change(
        db, cur, "schedule", schedule.id, "created", schedule.name
    )
    return schedule_dict(db, schedule)


def update_schedule(
    db: Session,
    cur: Any,
    schedule_id: int,
    body: Mapping[str, Any],
) -> Dict[str, Any]:
    """Update schedule fields and recalculate timing when necessary."""
    _require_admin(cur)
    body = _require_body(body)
    schedule = _site_schedule(db, cur, schedule_id)

    values = {
        column: getattr(schedule, column)
        for column in _INPUT_TO_COLUMN.values()
    }
    for input_name, column in _INPUT_TO_COLUMN.items():
        if input_name in body:
            values[column] = body[input_name]

    values["name"] = _schedule_name(values["name"])
    values["enabled"] = _schedule_enabled(values["enabled"])

    if values["name"] != schedule.name:
        _check_duplicate_name(
            db,
            cur.site.id,
            values["name"],
            exclude_id=schedule.id,
        )

    # Materialize valid weekday iterables once so validation, next_run and the
    # JSON column all see the same values. Invalid values are left for the
    # schedule validator to reject with its documented ValueError.
    weekdays = values["weekdays"]
    if weekdays is not None and not isinstance(weekdays, (str, bytes)):
        try:
            values["weekdays"] = list(weekdays)
        except TypeError:
            pass

    try:
        schedule_math.validate_schedule(
            frequency=values["frequency"],
            timezone=values["timezone"],
            time_of_day=values["time_of_day"],
            minute=values["minute"],
            interval_hours=values["interval_hours"],
            weekdays=values["weekdays"],
            day_of_month=values["day_of_month"],
            deadline_utc=values["deadline_utc"],
        )

        stored_values = dict(values)
        if stored_values["weekdays"] is None:
            stored_values["weekdays"] = []

        timing_changed = any(
            stored_values[column] != getattr(schedule, column)
            for column in _TIMING_COLUMNS
        )
        new_next_run = None
        if timing_changed:
            new_next_run = schedule_math.next_run(
                frequency=values["frequency"],
                after=utcnow(),
                tz=values["timezone"],
                time_of_day=values["time_of_day"],
                minute=values["minute"],
                interval_hours=values["interval_hours"],
                weekdays=values["weekdays"],
                day_of_month=values["day_of_month"],
            )
    except ValueError as exc:
        raise BadInput(str(exc)) from None

    for column, value in stored_values.items():
        setattr(schedule, column, value)
    if timing_changed:
        schedule.next_run_at = new_next_run

    db.flush()
    audit.log_change(
        db, cur, "schedule", schedule.id, "updated", schedule.name
    )
    return schedule_dict(db, schedule)


def delete_schedule(db: Session, cur: Any, schedule_id: int) -> None:
    """Delete an unused schedule from the caller's site."""
    _require_admin(cur)
    schedule = _site_schedule(db, cur, schedule_id)

    task = (
        db.query(Task.id)
        .filter(Task.schedule_id == schedule.id)
        .first()
    )
    if task is not None:
        raise Conflict("schedule has tasks")

    name = schedule.name
    db.delete(schedule)
    db.flush()
    audit.log_change(
        db, cur, "schedule", schedule_id, "deleted", name
    )
