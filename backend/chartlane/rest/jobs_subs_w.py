# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST endpoints for workbook and view subscriptions."""
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Body, Depends, Query, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.jobs import tasks_service
from chartlane.jobs.models import Schedule, Task
from chartlane.server import content_common, content_read, models

from .common import (
    apply_query,
    as_bool,
    as_list,
    paged,
    parse_filter,
    parse_paging,
    parse_sort,
    rest_current,
    site_guard,
)
from .errors import invalid_attribute, missing_attribute, not_found, translate


router = APIRouter()

_SUBSCRIPTION_FILTERS = {"subject": "str"}
_SUBSCRIPTION_SORTS = {"subject": "str", "id": "num"}
_CONTENT_TYPES = ("View", "Workbook")


def _is_admin(cur: Current) -> bool:
    role = getattr(cur.principal, "site_role", "") or ""
    return (
        bool(getattr(cur.user, "server_admin", False))
        or role == "ServerAdministrator"
        or role.startswith("SiteAdministrator")
    )


def _object(value: Any, attribute: str) -> Dict[str, Any]:
    if value is None:
        raise missing_attribute("subscription", attribute)
    if not isinstance(value, dict):
        raise invalid_attribute("subscription", attribute, value)
    return value


def _identifier(value: Any, attribute: str) -> int:
    if value is None:
        raise missing_attribute("subscription", attribute)
    if isinstance(value, bool):
        raise invalid_attribute("subscription", attribute, value)
    try:
        text = str(value).strip()
        parsed = int(text)
    except (TypeError, ValueError, OverflowError):
        raise invalid_attribute("subscription", attribute, value) from None
    if parsed < 1:
        raise invalid_attribute("subscription", attribute, value)
    return parsed


def _view_identifier(value: Any) -> int:
    """Treat a malformed view id as an unknown view, as for other view routes."""
    if value is None:
        raise missing_attribute("subscription", "content.id")
    if isinstance(value, bool):
        raise not_found("view", value)
    try:
        parsed = int(str(value).strip())
    except (TypeError, ValueError, OverflowError):
        raise not_found("view", value) from None
    if parsed < 1:
        raise not_found("view", value)
    return parsed


def _path_identifier(value: str) -> int:
    try:
        parsed = int(str(value).strip())
    except (TypeError, ValueError, OverflowError):
        raise not_found("subscription", value) from None
    if parsed < 1:
        raise not_found("subscription", value)
    return parsed


def _first_content_view(content: Dict[str, Any]) -> Optional[str]:
    # Sheet order is the workbook's stored order. Dashboards are used when the
    # workbook has no sheets, matching the task service's accepted view names.
    for section in ("sheets", "dashboards"):
        values = content.get(section)
        if not isinstance(values, dict):
            continue
        for name in values:
            if isinstance(name, str) and name:
                return name
    return None


def _resolve_content(
    db: Session,
    cur: Current,
    content: Dict[str, Any],
) -> Tuple[str, int, int, str]:
    """Return REST content type/id and the task's workbook id/view name."""
    content_type = content.get("type")
    if content_type is None:
        raise missing_attribute("subscription", "content.type")
    if content_type not in _CONTENT_TYPES:
        raise invalid_attribute("subscription", "content.type", content_type)

    raw_id = content.get("id")
    if content_type == "View":
        view_id = _view_identifier(raw_id)
        view = (
            db.query(models.WorkbookView)
            .join(
                models.Workbook,
                models.Workbook.id == models.WorkbookView.workbook_id,
            )
            .filter(
                models.WorkbookView.id == view_id,
                models.Workbook.site_id == cur.site.id,
            )
            .one_or_none()
        )
        if view is None:
            raise not_found("view", raw_id)
        return "View", view_id, view.workbook_id, view.name

    workbook_id = _identifier(raw_id, "content.id")
    workbook = (
        db.query(models.Workbook)
        .filter(
            models.Workbook.id == workbook_id,
            models.Workbook.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if workbook is None:
        raise not_found("workbook", raw_id)

    with translate("workbook"):
        workbook_content = content_read.get_content(
            db,
            cur,
            content_common.KINDS["workbook"],
            workbook_id,
        )

    view_name = _first_content_view(workbook_content)
    if view_name is None:
        # WorkbookView is also a useful fallback for older revisions whose
        # stored content did not retain sheet/dashboard insertion order.
        first_view = (
            db.query(models.WorkbookView)
            .filter(models.WorkbookView.workbook_id == workbook_id)
            .order_by(models.WorkbookView.position, models.WorkbookView.id)
            .first()
        )
        if first_view is not None:
            view_name = first_view.name

    if view_name is None:
        raise invalid_attribute("subscription", "content.id", raw_id)
    return "Workbook", workbook_id, workbook_id, view_name


def _id_text(value: Any) -> Optional[str]:
    return None if value is None else str(value)


def _subscription_row(
    task_id: int,
    target_id: int,
    schedule_id: Optional[int],
    owner_id: Optional[int],
    raw_params: Any,
) -> Dict[str, Any]:
    params = dict(raw_params) if isinstance(raw_params, dict) else {}

    content_type = params.get("contentType")
    content_id = params.get("contentId")
    if content_type not in _CONTENT_TYPES or content_id is None:
        # Tasks created through the Jobs API predate REST content metadata and
        # are workbook subscriptions unless explicitly marked otherwise.
        content_type = "Workbook"
        content_id = target_id

    raw_user_ids = params.get("userIds")
    user_ids = as_list(raw_user_ids) if raw_user_ids is not None else []
    user_id = user_ids[0] if user_ids else owner_id
    subject = params.get("subject")

    return {
        "id": str(task_id),
        "subject": subject if isinstance(subject, str) else "",
        "content": {
            "type": content_type,
            "id": _id_text(content_id),
        },
        "schedule": {"id": _id_text(schedule_id)},
        "user": {"id": _id_text(user_id)},
    }


@router.post("/sites/{site_id}/subscriptions", status_code=201)
def create_subscription(
    site_id: str,
    payload: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Create a scheduled subscription to a workbook or one of its views."""
    site_guard(cur, site_id)
    if not isinstance(payload, dict) or "subscription" not in payload:
        raise missing_attribute("subscription", "subscription")
    subscription = _object(payload.get("subscription"), "subscription")

    subject = subscription.get("subject")
    if subject is None:
        raise missing_attribute("subscription", "subject")
    if not isinstance(subject, str) or not subject.strip():
        raise invalid_attribute("subscription", "subject", subject)

    # XML requests can supply booleans as strings. attachImage does not change
    # M8's task parameters, but is normalized for consistent request handling.
    attach_image = as_bool(subscription.get("attachImage", False))
    attach_pdf = as_bool(subscription.get("attachPdf", False))
    _ = attach_image

    content = _object(subscription.get("content"), "content")
    schedule = _object(subscription.get("schedule"), "schedule")
    user = _object(subscription.get("user"), "user")

    content_type, content_id, workbook_id, view_name = _resolve_content(
        db, cur, content
    )

    raw_schedule_id = schedule.get("id")
    schedule_id = _identifier(raw_schedule_id, "schedule.id")
    schedule_row = (
        db.query(Schedule)
        .filter(
            Schedule.id == schedule_id,
            Schedule.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if schedule_row is None:
        raise not_found("schedule", raw_schedule_id)

    raw_user_id = user.get("id")
    user_id = _identifier(raw_user_id, "user.id")
    site_user = (
        db.query(models.SiteUser)
        .filter(
            models.SiteUser.site_id == cur.site.id,
            models.SiteUser.user_id == user_id,
        )
        .one_or_none()
    )
    if site_user is None:
        raise not_found("user", raw_user_id)

    # Task has no separate columns for the REST content identity. Retaining it
    # in params allows View and Workbook subscriptions to round-trip in lists.
    params = {
        "view": view_name,
        "format": "pdf" if attach_pdf else "png",
        "subject": subject,
        "userIds": [user_id],
        "contentType": content_type,
        "contentId": content_id,
    }
    task_body = {
        "kind": "subscription",
        "targetType": "workbook",
        "targetId": workbook_id,
        "scheduleId": schedule_id,
        "params": params,
    }

    with translate("subscription"):
        created = tasks_service.create_task(db, cur, task_body)

    created_params = created.get("params", params)
    row = _subscription_row(
        created["id"],
        created["targetId"],
        created.get("scheduleId"),
        created.get("ownerId"),
        created_params,
    )
    # The response must reflect the requested content even if a future task
    # service stops returning private round-trip metadata in task params.
    row.update(
        {
            "subject": subject,
            "content": {"type": content_type, "id": str(content_id)},
            "schedule": {"id": str(schedule_id)},
            "user": {"id": str(user_id)},
        }
    )
    return {"subscription": row}


@router.get("/sites/{site_id}/subscriptions")
def list_subscriptions(
    site_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter: Optional[str] = Query(None),
    sort: Optional[str] = Query(None),
    fields: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """List subscriptions visible to the current user on the token's site."""
    site_guard(cur, site_id)
    _ = fields

    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter, _SUBSCRIPTION_FILTERS)
    sorts = parse_sort(sort, _SUBSCRIPTION_SORTS)

    query = db.query(Task).filter(
        Task.site_id == cur.site.id,
        Task.kind == "subscription",
    )
    if not _is_admin(cur):
        query = query.filter(Task.owner_id == cur.user.id)

    tasks: List[Task] = query.order_by(Task.id).all()
    rows = [
        _subscription_row(
            task.id,
            task.target_id,
            task.schedule_id,
            task.owner_id,
            task.params,
        )
        for task in tasks
    ]
    page_rows, total = apply_query(rows, filters, sorts, size, number)
    return paged(
        "subscriptions",
        "subscription",
        page_rows,
        total,
        size,
        number,
    )


@router.delete("/sites/{site_id}/subscriptions/{subscription_id}", status_code=204)
def delete_subscription(
    site_id: str,
    subscription_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Delete a subscription without exposing tasks of other kinds."""
    site_guard(cur, site_id)
    task_id = _path_identifier(subscription_id)

    task = (
        db.query(Task)
        .filter(
            Task.id == task_id,
            Task.site_id == cur.site.id,
            Task.kind == "subscription",
        )
        .one_or_none()
    )
    if task is None:
        raise not_found("subscription", subscription_id)

    with translate("subscription"):
        tasks_service.delete_task(db, cur, task_id)
    return Response(status_code=204)
