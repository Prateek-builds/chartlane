# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Schedule and extract-refresh task endpoints for the REST API."""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.jobs.models import Schedule, Task

from .common import (
    apply_query,
    iso,
    paged,
    parse_filter,
    parse_paging,
    parse_sort,
    rest_current,
    site_guard,
)
from .users_groups import _require_admin


router = APIRouter()

_SCHEDULE_FIELDS = {
    "name": "str",
    "state": "str",
}


def load_schedules(db: Session, site_id: int) -> List[Dict[str, Any]]:
    """Load REST-ready schedule rows for a site, ordered by schedule id."""
    schedules = (
        db.query(Schedule)
        .filter(Schedule.site_id == site_id)
        .order_by(Schedule.id)
        .all()
    )
    return [
        {
            "id": str(schedule.id),
            "name": schedule.name,
            "state": "Active" if schedule.enabled else "Suspended",
            "type": "Extract",
            "frequency": schedule.frequency.capitalize(),
            "nextRunAt": iso(schedule.next_run_at) or None,
            "createdAt": iso(schedule.created_at),
            "frequencyDetails": {
                "start": schedule.time_of_day + ":00",
            },
        }
        for schedule in schedules
    ]


def load_tasks(db: Session, site_id: int) -> List[Dict[str, Any]]:
    """Load REST-ready extract-refresh tasks for a site, ordered by task id."""
    tasks = (
        db.query(Task)
        .filter(
            Task.site_id == site_id,
            Task.kind == "extract_refresh",
        )
        .order_by(Task.id)
        .all()
    )

    schedule_ids = {
        task.schedule_id
        for task in tasks
        if task.schedule_id is not None
    }
    schedules_by_id: Dict[int, Schedule] = {}
    if schedule_ids:
        schedules_by_id = {
            schedule.id: schedule
            for schedule in db.query(Schedule)
            .filter(Schedule.id.in_(schedule_ids))
            .all()
        }

    rows: List[Dict[str, Any]] = []
    for task in tasks:
        row: Dict[str, Any] = {
            "id": str(task.id),
            "type": "extractRefresh",
            "consecutiveFailedCount": str(task.consecutive_failures),
        }

        schedule = (
            schedules_by_id.get(task.schedule_id)
            if task.schedule_id is not None
            else None
        )
        if schedule is not None:
            row["schedule"] = {
                "id": str(schedule.id),
                "name": schedule.name,
            }

        row[task.target_type] = {"id": str(task.target_id)}
        rows.append(row)

    return rows


@router.get("/sites/{site_id}/schedules")
def list_schedules(
    site_id: str,
    page_size: Optional[str] = Query(default=None, alias="pageSize"),
    page_number: Optional[str] = Query(default=None, alias="pageNumber"),
    filter: Optional[str] = Query(default=None),
    sort: Optional[str] = Query(default=None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter, _SCHEDULE_FIELDS)
    # Without an explicit sort, retain the id ordering from load_schedules.
    sorts = (
        parse_sort(sort, _SCHEDULE_FIELDS)
        if sort is not None and sort.strip()
        else []
    )

    rows = load_schedules(db, cur.site.id)
    page_rows, total = apply_query(rows, filters, sorts, size, number)
    return paged(
        "schedules",
        "schedule",
        page_rows,
        total,
        size,
        number,
    )


@router.get("/sites/{site_id}/tasks/extractRefreshes")
def list_extract_refresh_tasks(
    site_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    _require_admin(cur)
    return {"tasks": {"task": load_tasks(db, cur.site.id)}}
