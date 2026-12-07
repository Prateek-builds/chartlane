# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create, update, and delete schedules through the REST API."""
import re
from typing import Any, Dict, Mapping

from fastapi import APIRouter, Body, Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.jobs import service

from . import schedules as schedule_read
from .common import as_list, rest_current, site_guard
from .errors import invalid_attribute, missing_attribute, not_found, translate
from .users_groups import _require_admin


router = APIRouter()

_FREQUENCIES = frozenset(("hourly", "daily", "weekly", "monthly"))
_WEEKDAYS = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}
_START_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$")
_SCHEDULES_PATH = "/sites/{site_id}/schedules"


def _path_id(value: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        raise not_found("Schedule") from None


def _schedule_input(body: Any) -> Mapping[str, Any]:
    if not isinstance(body, Mapping):
        raise invalid_attribute("request body")
    if "schedule" not in body:
        raise missing_attribute("schedule")

    schedule = body["schedule"]
    if not isinstance(schedule, Mapping):
        raise invalid_attribute("schedule")
    return schedule


def _frequency(value: Any) -> str:
    if not isinstance(value, str):
        raise invalid_attribute("schedule.frequency")
    frequency = value.strip().lower()
    if frequency not in _FREQUENCIES:
        raise invalid_attribute("schedule.frequency")
    return frequency


def _enabled(value: Any) -> bool:
    if not isinstance(value, str):
        raise invalid_attribute("schedule.state")
    state = value.strip().casefold()
    if state == "active":
        return True
    if state == "suspended":
        return False
    raise invalid_attribute("schedule.state")


def _time_of_day(value: Any) -> str:
    if not isinstance(value, str):
        raise invalid_attribute("schedule.frequencyDetails.start")
    match = _START_RE.fullmatch(value.strip())
    if match is None:
        raise invalid_attribute("schedule.frequencyDetails.start")
    return "%s:%s" % (match.group(1), match.group(2))


def _integer(value: Any, field: str) -> int:
    if isinstance(value, bool):
        raise invalid_attribute(field)
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        raise invalid_attribute(field) from None


def _weekday(value: Any) -> int:
    field = "schedule.frequencyDetails.intervals.interval.weekDay"
    if not isinstance(value, str):
        raise invalid_attribute(field)
    try:
        return _WEEKDAYS[value.strip().casefold()]
    except KeyError:
        raise invalid_attribute(field) from None


def _map_frequency_details(
    details: Mapping[str, Any],
    mapped: Dict[str, Any],
) -> None:
    if "start" in details:
        mapped["timeOfDay"] = _time_of_day(details["start"])

    if "intervals" not in details:
        return

    intervals = details["intervals"]
    if intervals is None:
        return
    if not isinstance(intervals, Mapping):
        raise invalid_attribute("schedule.frequencyDetails.intervals")

    entries = as_list(intervals.get("interval"))
    weekdays = []
    for entry in entries:
        if not isinstance(entry, Mapping):
            raise invalid_attribute(
                "schedule.frequencyDetails.intervals.interval"
            )

        if "hours" in entry:
            mapped["intervalHours"] = _integer(
                entry["hours"],
                "schedule.frequencyDetails.intervals.interval.hours",
            )
        if "weekDay" in entry:
            weekdays.append(_weekday(entry["weekDay"]))
        if "monthDay" in entry:
            mapped["dayOfMonth"] = _integer(
                entry["monthDay"],
                "schedule.frequencyDetails.intervals.interval.monthDay",
            )

    # Materialize the list even when it is empty. This also clears weekdays
    # when an existing schedule changes from weekly to another frequency.
    mapped["weekdays"] = weekdays


def _map_schedule(
    schedule: Mapping[str, Any],
    creating: bool,
) -> Dict[str, Any]:
    mapped: Dict[str, Any] = {}

    if creating and "name" not in schedule:
        raise missing_attribute("schedule.name")
    if "name" in schedule:
        name = schedule["name"]
        if not isinstance(name, str) or not name:
            raise invalid_attribute("schedule.name")
        mapped["name"] = name

    if creating and "frequency" not in schedule:
        raise missing_attribute("schedule.frequency")
    if "frequency" in schedule:
        mapped["frequency"] = _frequency(schedule["frequency"])

    if "state" in schedule:
        mapped["enabled"] = _enabled(schedule["state"])

    if "frequencyDetails" in schedule:
        details = schedule["frequencyDetails"]
        if details is not None:
            if not isinstance(details, Mapping):
                raise invalid_attribute("schedule.frequencyDetails")
            _map_frequency_details(details, mapped)

    return mapped


def _schedule_envelope(
    db: Session,
    site_id: int,
    schedule_id: Any,
) -> Dict[str, Any]:
    row = next(
        (
            row
            for row in schedule_read.load_schedules(db, site_id)
            if row["id"] == str(schedule_id)
        ),
        None,
    )
    if row is None:
        raise not_found("Schedule")
    return {"schedule": row}


@router.post(_SCHEDULES_PATH, status_code=201)
def create_schedule(
    site_id: str,
    body: Any = Body(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Create a schedule from Tableau-shaped frequency details."""
    site_guard(cur, site_id)
    _require_admin(cur)
    mapped = _map_schedule(_schedule_input(body), creating=True)

    with translate("Schedule"):
        created = service.create_schedule_api(db, cur, mapped)
    return _schedule_envelope(db, cur.site.id, created["id"])


@router.put("/sites/{site_id}/schedules/{schedule_id}")
def update_schedule(
    site_id: str,
    schedule_id: str,
    body: Any = Body(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Update the supplied schedule fields, retaining all omitted fields."""
    site_guard(cur, site_id)
    _require_admin(cur)
    target_id = _path_id(schedule_id)
    mapped = _map_schedule(_schedule_input(body), creating=False)

    with translate("Schedule"):
        updated = service.update_schedule(db, cur, target_id, mapped)
    return _schedule_envelope(db, cur.site.id, updated["id"])


@router.delete("/sites/{site_id}/schedules/{schedule_id}", status_code=204)
def delete_schedule(
    site_id: str,
    schedule_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Delete a schedule that has no tasks attached to it."""
    site_guard(cur, site_id)
    _require_admin(cur)
    target_id = _path_id(schedule_id)

    with translate("Schedule"):
        service.delete_schedule(db, cur, target_id)
    return Response(status_code=204)


def _has_route(target: APIRouter, path: str, method: str) -> bool:
    """Check for a route, allowing for a version prefix baked into its path."""
    for route in target.routes:
        route_path = getattr(route, "path", None)
        methods = getattr(route, "methods", None) or set()
        if (
            isinstance(route_path, str)
            and route_path.endswith(path)
            and method in methods
        ):
            return True
    return False


def _register_write_routes() -> None:
    """Register writes regardless of whether the read router was already copied.

    Including an APIRouter copies its routes. Consequently, adding these routes
    only to ``schedules.router`` loses them when that router was included in the
    versioned router before this module was imported.
    """
    try:
        from . import router as versioned_router
    except ImportError:
        versioned_router = None

    if not isinstance(versioned_router, APIRouter):
        candidate = getattr(versioned_router, "router", None)
        if isinstance(candidate, APIRouter):
            versioned_router = candidate

    if isinstance(versioned_router, APIRouter) and _has_route(
        versioned_router,
        _SCHEDULES_PATH,
        "GET",
    ):
        if not _has_route(versioned_router, _SCHEDULES_PATH, "POST"):
            versioned_router.include_router(router)
        return

    # If the read router has not yet been copied, attaching the write routes to
    # it ensures that both reads and writes are included during application
    # assembly. The standalone router remains available for explicit composition.
    if not _has_route(schedule_read.router, _SCHEDULES_PATH, "POST"):
        schedule_read.router.include_router(router)


_register_write_routes()
