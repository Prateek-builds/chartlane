# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Write endpoints for schedules, extract refreshes, and subscriptions."""
import re
from contextlib import contextmanager
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Body, Depends, Query, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.jobs import service as schedule_service
from chartlane.jobs.models import JobRow, Schedule, Task
from chartlane.jobs.tasks_service import (
    create_task,
    delete_task,
    list_tasks,
    run_task,
)
from chartlane.server import content_common, content_read, models
from chartlane.server.errors import ServerError

from . import common as _common
from .common import (
    RestError,
    apply_query,
    iso,
    paged,
    parse_paging,
    rest_current,
    site_guard,
)
from .users_groups import _require_admin

try:
    from .errors import not_found as _errors_not_found
    from .errors import translate as _errors_translate
except ImportError:
    _errors_not_found = None
    _errors_translate = None


router = APIRouter()

_FREQUENCIES = {
    "hourly": "hourly",
    "daily": "daily",
    "weekly": "weekly",
    "monthly": "monthly",
}
_FREQUENCY_NAMES = {
    "hourly": "Hourly",
    "daily": "Daily",
    "weekly": "Weekly",
    "monthly": "Monthly",
}
_WEEKDAYS = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}
_WEEKDAY_NAMES = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)
_TIME_RE = re.compile(r"^(\d{2}):(\d{2})(?::(\d{2}))?$")


def _as_list_fallback(value: Any) -> List[Any]:
    if value is None:
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, tuple):
        return list(value)
    return [value]


def _as_bool_fallback(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    if isinstance(value, str):
        return value.strip().casefold() in ("1", "true", "yes", "on")
    return bool(value)


# Use the shared normalizers when available. The fallbacks also keep this
# module importable while the shared REST helpers are being assembled.
as_list = getattr(_common, "as_list", _as_list_fallback)
as_bool = getattr(_common, "as_bool", _as_bool_fallback)


def _missing(attribute: str) -> RestError:
    return RestError(
        400,
        "400001",
        "Bad Request",
        "Missing required attribute '%s'" % attribute,
    )


def _invalid(attribute: str, detail: Optional[str] = None) -> RestError:
    return RestError(
        400,
        "400003",
        "Bad Request",
        detail or "Invalid value for attribute '%s'" % attribute,
    )


def _conflict(detail: str) -> RestError:
    return RestError(409, "409000", "Conflict", detail)


def _fallback_not_found(
    resource: str,
    identifier: Any = None,
) -> RestError:
    if identifier is None:
        detail = "%s not found" % resource
    else:
        detail = "%s %s not found" % (resource, identifier)
    return RestError(404, "404000", "Not Found", detail)


def not_found(resource: str, identifier: Any) -> RestError:
    """Build a not-found error using the shared helper's two-argument API."""
    if _errors_not_found is not None:
        return _errors_not_found(resource, str(identifier))
    return _fallback_not_found(resource, identifier)


if _errors_translate is not None:
    translate = _errors_translate
else:

    @contextmanager
    def translate(resource: str):
        """Translate service errors when the shared error helper is absent."""
        try:
            yield
        except ServerError as exc:
            status = getattr(exc, "status", 500)
            detail = getattr(exc, "detail", None) or str(exc)
            if status == 404:
                raise _fallback_not_found(resource) from None
            if status == 409:
                raise _conflict(detail) from None
            if status == 403:
                raise RestError(403, "403002", "Forbidden", detail) from None
            if status == 401:
                raise RestError(401, "401002", "Unauthorized", detail) from None
            if status in (400, 413, 422):
                raise RestError(400, "400000", "Bad Request", detail) from None
            raise


def _path_id(value: str, resource: str) -> int:
    try:
        parsed = int(value)
        if parsed < 1:
            raise ValueError("invalid id")
        return parsed
    except (TypeError, ValueError):
        raise not_found(resource, value) from None


def _body_id(value: Any, attribute: str) -> int:
    if value is None:
        raise _missing(attribute)
    if isinstance(value, bool):
        raise _invalid(attribute)
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, str) and value.strip().isdigit():
        parsed = int(value.strip())
    else:
        raise _invalid(attribute)
    if parsed < 1:
        raise _invalid(attribute)
    return parsed


def _mapping(value: Any, attribute: str) -> Dict[str, Any]:
    if value is None:
        raise _missing(attribute)
    if not isinstance(value, dict):
        raise _invalid(attribute)
    return value


def _integer_attribute(
    value: Any,
    attribute: str,
    minimum: int,
    maximum: Optional[int] = None,
) -> int:
    if isinstance(value, bool):
        raise _invalid(attribute)
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, str) and value.strip().isdigit():
        parsed = int(value.strip())
    else:
        raise _invalid(attribute)
    if parsed < minimum or (maximum is not None and parsed > maximum):
        raise _invalid(attribute)
    return parsed


def _time_of_day(value: Any) -> str:
    if not isinstance(value, str):
        raise _invalid("schedule.frequencyDetails.start")
    match = _TIME_RE.fullmatch(value.strip())
    if match is None:
        raise _invalid("schedule.frequencyDetails.start")
    hour, minute, second = match.groups()
    if int(hour) > 23 or int(minute) > 59 or int(second or "0") > 59:
        raise _invalid("schedule.frequencyDetails.start")
    return "%s:%s" % (hour, minute)


def _load_schedule(db: Session, cur: Current, schedule_id: int) -> Schedule:
    schedule = db.get(Schedule, schedule_id)
    if schedule is None or schedule.site_id != cur.site.id:
        raise not_found("Schedule", schedule_id)
    return schedule


def _schedule_service_body(
    raw: Any,
    existing: Optional[Schedule],
    creating: bool,
) -> Dict[str, Any]:
    schedule = _mapping(raw, "schedule")

    if "name" in schedule:
        name = schedule["name"]
    elif creating:
        raise _missing("schedule.name")
    else:
        name = existing.name if existing is not None else ""
    if not isinstance(name, str) or not name.strip():
        raise _invalid("schedule.name")
    name = name.strip()

    if "frequency" in schedule:
        raw_frequency = schedule["frequency"]
    elif creating:
        raise _missing("schedule.frequency")
    else:
        raw_frequency = existing.frequency if existing is not None else ""
    if not isinstance(raw_frequency, str):
        raise _invalid("schedule.frequency")
    frequency = _FREQUENCIES.get(raw_frequency.strip().casefold())
    if frequency is None:
        raise _invalid("schedule.frequency")

    if "state" in schedule:
        state = schedule["state"]
        if not isinstance(state, str):
            raise _invalid("schedule.state")
        normalized_state = state.strip().casefold()
        if normalized_state not in ("active", "suspended"):
            raise _invalid("schedule.state")
        enabled = normalized_state == "active"
    else:
        enabled = existing.enabled if existing is not None else True

    time_of_day = existing.time_of_day if existing is not None else "00:00"
    interval_hours = existing.interval_hours if existing is not None else 1
    weekdays = list(existing.weekdays or []) if existing is not None else []
    day_of_month = existing.day_of_month if existing is not None else 1

    if "frequencyDetails" in schedule:
        details = _mapping(
            schedule["frequencyDetails"], "schedule.frequencyDetails"
        )
        if "start" in details:
            time_of_day = _time_of_day(details["start"])

        if "intervals" in details:
            intervals = details["intervals"] or {}
            if not isinstance(intervals, dict):
                raise _invalid("schedule.frequencyDetails.intervals")
            items = as_list(intervals.get("interval"))

            if frequency == "hourly" and items:
                item = items[0]
                if not isinstance(item, dict) or "hours" not in item:
                    raise _invalid("schedule.frequencyDetails.intervals")
                interval_hours = _integer_attribute(
                    item["hours"],
                    "schedule.frequencyDetails.intervals.hours",
                    1,
                )
            elif frequency == "weekly":
                parsed_weekdays: List[int] = []
                for item in items:
                    if not isinstance(item, dict) or "weekDay" not in item:
                        raise _invalid("schedule.frequencyDetails.intervals")
                    weekday = item["weekDay"]
                    if not isinstance(weekday, str):
                        raise _invalid("schedule.frequencyDetails.intervals")
                    number = _WEEKDAYS.get(weekday.strip().casefold())
                    if number is None:
                        raise _invalid("schedule.frequencyDetails.intervals")
                    if number not in parsed_weekdays:
                        parsed_weekdays.append(number)
                weekdays = sorted(parsed_weekdays)
            elif frequency == "monthly" and items:
                item = items[0]
                if not isinstance(item, dict) or "monthDay" not in item:
                    raise _invalid("schedule.frequencyDetails.intervals")
                day_of_month = _integer_attribute(
                    item["monthDay"],
                    "schedule.frequencyDetails.intervals.monthDay",
                    1,
                    31,
                )

    return {
        "name": name,
        "enabled": bool(enabled),
        "frequency": frequency,
        "timeOfDay": time_of_day,
        "intervalHours": interval_hours,
        "weekdays": weekdays,
        "dayOfMonth": day_of_month,
    }


def _schedule_row(schedule: Schedule) -> Dict[str, Any]:
    frequency = schedule.frequency.lower()
    intervals: List[Dict[str, str]] = []
    if frequency == "hourly":
        intervals.append({"hours": str(schedule.interval_hours)})
    elif frequency == "weekly":
        for weekday in schedule.weekdays or []:
            if isinstance(weekday, int) and 0 <= weekday < 7:
                intervals.append({"weekDay": _WEEKDAY_NAMES[weekday]})
    elif frequency == "monthly":
        intervals.append({"monthDay": str(schedule.day_of_month)})

    start = schedule.time_of_day or "00:00"
    if len(start) == 5:
        start += ":00"

    return {
        "id": str(schedule.id),
        "name": schedule.name,
        "state": "Active" if schedule.enabled else "Suspended",
        "type": "Extract",
        "frequency": _FREQUENCY_NAMES.get(
            frequency, schedule.frequency.capitalize()
        ),
        "nextRunAt": iso(schedule.next_run_at),
        "createdAt": iso(schedule.created_at),
        "frequencyDetails": {
            "start": start,
            "intervals": {"interval": intervals},
        },
    }


def _result_id(result: Any) -> Optional[int]:
    value: Any = None
    if isinstance(result, dict):
        value = result.get("id")
        if value is None and "schedule" in result:
            nested = result["schedule"]
            if isinstance(nested, dict):
                value = nested.get("id")
            else:
                value = getattr(nested, "id", None)
    else:
        value = getattr(result, "id", None)
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _load_typed_task(
    db: Session,
    cur: Current,
    task_id: int,
    kind: str,
    resource: str,
) -> Task:
    task = db.get(Task, task_id)
    if (
        task is None
        or task.site_id != cur.site.id
        or task.kind != kind
    ):
        raise not_found(resource, task_id)
    return task


def _job_body(db: Session, result: Dict[str, Any]) -> Dict[str, Any]:
    job_id = result.get("id")
    created_at = result.get("createdAt") or result.get("runAt")
    try:
        row = db.get(JobRow, int(job_id))
    except (TypeError, ValueError):
        row = None
    if row is not None:
        created_at = iso(row.created_at)

    return {
        "job": {
            "id": str(job_id),
            "mode": "Asynchronous",
            "type": "RefreshExtract",
            "createdAt": created_at,
        }
    }


def _view_model() -> Any:
    for name in ("WorkbookView", "View"):
        candidate = getattr(models, name, None)
        if (
            candidate is not None
            and hasattr(candidate, "id")
            and hasattr(candidate, "workbook_id")
        ):
            return candidate
    return None


def _view_rows(value: Any) -> List[Any]:
    if value is None:
        return []
    if isinstance(value, dict):
        if "views" in value:
            return _view_rows(value["views"])
        if "view" in value:
            return _view_rows(value["view"])
        if "id" in value:
            return [value]
        return []
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def _load_views(loader: Any, db: Session, cur: Current, workbook: Any) -> Any:
    try:
        return loader(db, cur, workbook.id)
    except TypeError:
        return loader(db, workbook.id)


def _resolve_view(
    db: Session,
    cur: Current,
    view_id: int,
) -> Tuple[models.Workbook, str]:
    model = _view_model()
    if model is not None:
        view = db.get(model, view_id)
        if view is not None:
            workbook = db.get(models.Workbook, view.workbook_id)
            if workbook is None or workbook.site_id != cur.site.id:
                raise not_found("View", view_id)
            name = getattr(view, "name", None) or getattr(
                view, "sheet_name", None
            )
            if not isinstance(name, str) or not name:
                raise not_found("View", view_id)
            return workbook, name

    # Content stores can expose synthesized views through workbook_views
    # rather than an ORM model. Resolve those without assuming a view table.
    loader = getattr(content_read, "workbook_views", None)
    if not callable(loader):
        loader = getattr(content_common, "workbook_views", None)
    if callable(loader):
        workbooks = (
            db.query(models.Workbook)
            .filter(models.Workbook.site_id == cur.site.id)
            .order_by(models.Workbook.id)
            .all()
        )
        for workbook in workbooks:
            try:
                rows = _load_views(loader, db, cur, workbook)
            except (ServerError, TypeError):
                continue
            for row in _view_rows(rows):
                if isinstance(row, dict):
                    row_id = row.get("id")
                    name = (
                        row.get("name")
                        or row.get("sheetName")
                        or row.get("sheet_name")
                    )
                else:
                    row_id = getattr(row, "id", None)
                    name = getattr(row, "name", None) or getattr(
                        row, "sheet_name", None
                    )
                if (
                    str(row_id) == str(view_id)
                    and isinstance(name, str)
                    and name
                ):
                    return workbook, name

    raise not_found("View", view_id)


def _default_view_name(
    db: Session,
    cur: Current,
    workbook: models.Workbook,
) -> str:
    with translate("Workbook"):
        content = content_read.get_content(
            db,
            cur,
            content_common.KINDS["workbook"],
            workbook.id,
        )
    sheets = content.get("sheets", {})
    if isinstance(sheets, dict) and sheets:
        return next(iter(sheets))
    dashboards = content.get("dashboards", {})
    if isinstance(dashboards, dict) and dashboards:
        return next(iter(dashboards))
    raise _invalid(
        "subscription.content",
        "The workbook has no view that can be subscribed to",
    )


def _subscription_row(task: Dict[str, Any]) -> Dict[str, Any]:
    params = dict(task.get("params") or {})
    content_type = params.get("contentType")
    content_id = params.get("contentId")
    if content_type not in ("View", "Workbook"):
        content_type = "Workbook"
        content_id = task.get("targetId")
    if content_id is None:
        content_id = task.get("targetId")

    user_ids = params.get("userIds")
    if isinstance(user_ids, list) and user_ids:
        user_id = user_ids[0]
    else:
        user_id = task.get("ownerId")

    row: Dict[str, Any] = {
        "id": str(task.get("id")),
        "subject": params.get("subject") or "",
        "content": {
            "type": content_type,
            "id": str(content_id),
        },
        "user": {"id": str(user_id)},
    }
    if task.get("scheduleId") is not None:
        row["schedule"] = {"id": str(task["scheduleId"])}
    return row


@router.post("/sites/{site_id}/schedules", status_code=201)
def create_schedule_rest(
    site_id: str,
    payload: Any = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    _require_admin(cur)
    if not isinstance(payload, dict) or "schedule" not in payload:
        raise _missing("schedule")
    mapped = _schedule_service_body(payload["schedule"], None, True)

    duplicate = (
        db.query(Schedule)
        .filter(
            Schedule.site_id == cur.site.id,
            Schedule.name == mapped["name"],
        )
        .one_or_none()
    )
    if duplicate is not None:
        raise _conflict("A schedule with this name already exists")

    with translate("Schedule"):
        result = schedule_service.create_schedule_api(db, cur, mapped)

    schedule: Optional[Schedule] = None
    result_id = _result_id(result)
    if result_id is not None:
        schedule = db.get(Schedule, result_id)
    if schedule is None:
        schedule = (
            db.query(Schedule)
            .filter(
                Schedule.site_id == cur.site.id,
                Schedule.name == mapped["name"],
            )
            .one_or_none()
        )
    if schedule is None or schedule.site_id != cur.site.id:
        identifier = result_id if result_id is not None else mapped["name"]
        raise not_found("Schedule", identifier)
    return {"schedule": _schedule_row(schedule)}


@router.put("/sites/{site_id}/schedules/{schedule_id}")
def update_schedule_rest(
    site_id: str,
    schedule_id: str,
    payload: Any = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    _require_admin(cur)
    target_id = _path_id(schedule_id, "Schedule")
    existing = _load_schedule(db, cur, target_id)
    if not isinstance(payload, dict) or "schedule" not in payload:
        raise _missing("schedule")
    mapped = _schedule_service_body(payload["schedule"], existing, False)

    duplicate = (
        db.query(Schedule)
        .filter(
            Schedule.site_id == cur.site.id,
            Schedule.name == mapped["name"],
            Schedule.id != target_id,
        )
        .one_or_none()
    )
    if duplicate is not None:
        raise _conflict("A schedule with this name already exists")

    with translate("Schedule"):
        schedule_service.update_schedule(db, cur, target_id, mapped)
    schedule = _load_schedule(db, cur, target_id)
    return {"schedule": _schedule_row(schedule)}


@router.delete("/sites/{site_id}/schedules/{schedule_id}", status_code=204)
def delete_schedule_rest(
    site_id: str,
    schedule_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    _require_admin(cur)
    target_id = _path_id(schedule_id, "Schedule")
    _load_schedule(db, cur, target_id)
    with translate("Schedule"):
        schedule_service.delete_schedule(db, cur, target_id)
    return Response(status_code=204)


@router.post("/sites/{site_id}/tasks/extractRefreshes", status_code=201)
def create_extract_refresh(
    site_id: str,
    payload: Any = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    if not isinstance(payload, dict) or "extractRefresh" not in payload:
        raise _missing("extractRefresh")
    extract = _mapping(payload["extractRefresh"], "extractRefresh")

    if "workbook" in extract:
        raise RestError(
            400,
            "400003",
            "Bad Request",
            "Workbook extract refresh tasks are not supported",
        )

    raw_type = extract.get("type")
    if raw_type is None:
        raise _missing("extractRefresh.type")
    modes = {
        "FullRefresh": "full",
        "IncrementalRefresh": "incremental",
    }
    mode = modes.get(raw_type) if isinstance(raw_type, str) else None
    if mode is None:
        raise _invalid("extractRefresh.type")

    datasource = _mapping(
        extract.get("datasource"), "extractRefresh.datasource"
    )
    datasource_id = _body_id(
        datasource.get("id"), "extractRefresh.datasource.id"
    )

    params: Dict[str, Any] = {"mode": mode}
    if mode == "incremental":
        key = extract.get("key")
        if key is None:
            raise _missing("extractRefresh.key")
        if not isinstance(key, str) or not key:
            raise _invalid("extractRefresh.key")
        params["key"] = key

    raw_schedule = payload.get("schedule", extract.get("schedule"))
    schedule_id: Optional[int] = None
    if raw_schedule is not None:
        schedule = _mapping(raw_schedule, "schedule")
        schedule_id = _body_id(schedule.get("id"), "schedule.id")

    body = {
        "kind": "extract_refresh",
        "targetType": "datasource",
        "targetId": datasource_id,
        "params": params,
        "scheduleId": schedule_id,
    }
    with translate("Extract refresh task"):
        created = create_task(db, cur, body)

    refresh: Dict[str, Any] = {
        "id": str(created["id"]),
        "type": "IncrementalRefresh" if mode == "incremental" else "FullRefresh",
        "datasource": {"id": str(created["targetId"])},
    }
    if created.get("scheduleId") is not None:
        refresh["schedule"] = {"id": str(created["scheduleId"])}
    return {"task": {"extractRefresh": refresh}}


@router.delete(
    "/sites/{site_id}/tasks/extractRefreshes/{task_id}",
    status_code=204,
)
def delete_extract_refresh(
    site_id: str,
    task_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    target_id = _path_id(task_id, "Task")
    _load_typed_task(db, cur, target_id, "extract_refresh", "Task")
    with translate("Task"):
        delete_task(db, cur, target_id)
    return Response(status_code=204)


@router.post(
    "/sites/{site_id}/tasks/extractRefreshes/{task_id}/runNow",
    status_code=202,
)
def run_extract_refresh_now(
    site_id: str,
    task_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    target_id = _path_id(task_id, "Task")
    _load_typed_task(db, cur, target_id, "extract_refresh", "Task")
    with translate("Task"):
        result = run_task(db, cur, target_id)
    return _job_body(db, result)


@router.post(
    "/sites/{site_id}/datasources/{datasource_id}/refresh",
    status_code=202,
)
def refresh_datasource_now(
    site_id: str,
    datasource_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    target_id = _path_id(datasource_id, "Data source")

    task = (
        db.query(Task)
        .filter(
            Task.site_id == cur.site.id,
            Task.kind == "extract_refresh",
            Task.target_type == "datasource",
            Task.target_id == target_id,
            Task.schedule_id.is_(None),
        )
        .order_by(Task.id)
        .first()
    )

    if task is None:
        body = {
            "kind": "extract_refresh",
            "targetType": "datasource",
            "targetId": target_id,
            "params": {"mode": "full"},
            "scheduleId": None,
        }
        with translate("Data source"):
            created = create_task(db, cur, body)
        task_id = int(created["id"])
    else:
        task_id = task.id

    with translate("Data source"):
        result = run_task(db, cur, task_id)
    return _job_body(db, result)


@router.post("/sites/{site_id}/subscriptions", status_code=201)
def create_subscription(
    site_id: str,
    payload: Any = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    if not isinstance(payload, dict) or "subscription" not in payload:
        raise _missing("subscription")
    subscription = _mapping(payload["subscription"], "subscription")

    subject = subscription.get("subject")
    if subject is None:
        raise _missing("subscription.subject")
    if not isinstance(subject, str) or not subject.strip():
        raise _invalid("subscription.subject")

    content = _mapping(subscription.get("content"), "subscription.content")
    content_type = content.get("type")
    if content_type not in ("View", "Workbook"):
        raise _invalid("subscription.content.type")
    content_id = _body_id(content.get("id"), "subscription.content.id")

    if content_type == "View":
        workbook, view_name = _resolve_view(db, cur, content_id)
    else:
        workbook = db.get(models.Workbook, content_id)
        if workbook is None or workbook.site_id != cur.site.id:
            raise not_found("Workbook", content_id)
        view_name = _default_view_name(db, cur, workbook)

    schedule = _mapping(subscription.get("schedule"), "subscription.schedule")
    schedule_id = _body_id(schedule.get("id"), "subscription.schedule.id")
    user = _mapping(subscription.get("user"), "subscription.user")
    user_id = _body_id(user.get("id"), "subscription.user.id")

    membership = (
        db.query(models.SiteUser)
        .filter(
            models.SiteUser.site_id == cur.site.id,
            models.SiteUser.user_id == user_id,
        )
        .one_or_none()
    )
    if membership is None or db.get(models.User, user_id) is None:
        raise not_found("User", user_id)

    attach_image = bool(as_bool(subscription.get("attachImage", False)))
    attach_pdf = bool(as_bool(subscription.get("attachPdf", False)))
    params = {
        "view": view_name,
        "format": "pdf" if attach_pdf else "png",
        "subject": subject,
        "userIds": [user_id],
        "contentType": content_type,
        "contentId": str(content_id),
        "attachImage": attach_image,
        "attachPdf": attach_pdf,
    }
    body = {
        "kind": "subscription",
        "targetType": "workbook",
        "targetId": workbook.id,
        "params": params,
        "scheduleId": schedule_id,
    }
    with translate("Subscription"):
        created = create_task(db, cur, body)
    return {"subscription": _subscription_row(created)}


@router.get("/sites/{site_id}/subscriptions")
def list_subscriptions(
    site_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    site_guard(cur, site_id)
    size, number = parse_paging(page_size, page_number)
    tasks = list_tasks(db, cur, kind="subscription")
    rows = [_subscription_row(task) for task in tasks]
    page_rows, total = apply_query(rows, [], [], size, number)
    return paged(
        "subscriptions",
        "subscription",
        page_rows,
        total,
        size,
        number,
    )


@router.delete(
    "/sites/{site_id}/subscriptions/{subscription_id}",
    status_code=204,
)
def delete_subscription(
    site_id: str,
    subscription_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    site_guard(cur, site_id)
    target_id = _path_id(subscription_id, "Subscription")
    _load_typed_task(db, cur, target_id, "subscription", "Subscription")
    with translate("Subscription"):
        delete_task(db, cur, target_id)
    return Response(status_code=204)
