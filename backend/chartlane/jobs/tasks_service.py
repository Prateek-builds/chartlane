# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Task, job, and extract-run services for the server Jobs API."""
import math
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from chartlane.jobs import audit, queue, scheduler, stores
from chartlane.jobs.models import JobRow, Schedule, Task
from chartlane.server import content_common, content_read, events
from chartlane.server.errors import BadInput, Conflict, NotFound
from chartlane.server.models import CustomView, DataSource, User, Workbook

_ADMIN_ROLES = {"ServerAdministrator", "SiteAdministratorCreator", "SiteAdministratorExplorer"}
_TARGETS = {
    "extract_refresh": "datasource",
    "subscription": "workbook",
    "data_alert": "workbook",
}
_CAPABILITIES = {
    "extract_refresh": "Write",
    "subscription": "Read",
    "data_alert": "ExportData",
}
_OPERATORS = {">", ">=", "<", "<=", "==", "!="}
_SUBSCRIPTION_FORMATS = ("png", "pdf", "pptx", "csv", "xlsx")
_DATA_SUBSCRIPTION_FORMATS = ("csv", "xlsx")


def _iso(value: Any) -> Optional[str]:
    return value.isoformat() if value is not None else None


def _extract_iso_utc(value: Any) -> Optional[str]:
    """Serialize an extract timestamp, converting epoch seconds as UTC."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return datetime.utcfromtimestamp(value).isoformat() + "Z"
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if value is not None and not isinstance(value, str):
        return str(value)
    return value


def _is_admin(cur: Any) -> bool:
    return cur.principal.site_role in _ADMIN_ROLES


def _integer(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _load_target(
    db: Session, cur: Any, kind: str, target_id: int
) -> Any:
    target_type = _TARGETS[kind]
    # load_item deliberately hides unreadable content as 404 and reports a
    # present-but-missing Write/export capability as 403. Subscription export
    # capabilities are checked after their format has been validated.
    return content_common.load_item(
        db,
        cur,
        content_common.KINDS[target_type],
        target_id,
        need=_CAPABILITIES[kind],
    )


def _check_extract_origin(
    db: Session, cur: Any, target_id: int
) -> None:
    """Refuse refresh tasks for extracts without a live connection."""
    content = content_read.get_content(
        db, cur, content_common.KINDS["datasource"], target_id
    )
    if not isinstance(content, dict):
        content = {}
    nested = content.get("datasource")
    if isinstance(nested, dict):
        content = nested

    if content.get("kind") in ("extract", "store") or not isinstance(
        content.get("connection"), dict
    ):
        raise BadInput(
            {
                "code": "extract_no_origin",
                "message": (
                    "This extract has no live source to refresh from. "
                    "Re-publish the data source from its live connection "
                    "to schedule refreshes."
                ),
            }
        )


def _schedule_id(db: Session, cur: Any, value: Any) -> Optional[int]:
    if value is None:
        return None
    if not _integer(value):
        raise BadInput("invalid scheduleId")
    schedule = (
        db.query(Schedule)
        .filter(Schedule.id == value, Schedule.site_id == cur.site.id)
        .one_or_none()
    )
    if schedule is None:
        raise NotFound("schedule not found")
    return schedule.id


def task_dict(db: Session, cur: Any, task: Task) -> Dict[str, Any]:
    """Serialize a task with its target, owner, and schedule names."""
    model = {
        "workbook": Workbook,
        "datasource": DataSource,
    }.get(task.target_type)
    target = db.get(model, task.target_id) if model is not None else None
    if target is not None and target.site_id != task.site_id:
        target = None

    owner = db.get(User, task.owner_id) if task.owner_id is not None else None
    schedule = (
        db.get(Schedule, task.schedule_id)
        if task.schedule_id is not None
        else None
    )
    if schedule is not None and schedule.site_id != task.site_id:
        schedule = None

    return {
        "id": task.id,
        "kind": task.kind,
        "targetType": task.target_type,
        "targetId": task.target_id,
        "targetName": target.name if target is not None else "",
        "params": dict(task.params or {}),
        "ownerId": task.owner_id,
        "ownerName": owner.display_name if owner is not None else "",
        "scheduleId": task.schedule_id,
        "scheduleName": schedule.name if schedule is not None else "",
        "enabled": bool(task.enabled),
        "lastStatus": task.last_status,
        "lastRunAt": _iso(task.last_run_at),
        "nextRunAt": _iso(schedule.next_run_at) if schedule else None,
        "consecutiveFailures": task.consecutive_failures or 0,
    }


def _task_name(db: Session, task: Task) -> str:
    """Return the audit name in the form '<kind> <target name>'."""
    model = {
        "workbook": Workbook,
        "datasource": DataSource,
    }.get(task.target_type)
    target = db.get(model, task.target_id) if model is not None else None
    if target is not None and target.site_id != task.site_id:
        target = None
    target_name = target.name if target is not None else ""
    return "%s %s" % (task.kind, target_name)


def list_tasks(
    db: Session,
    cur: Any,
    kind: Optional[str] = None,
    target_id: Optional[int] = None,
    mine: bool = False,
) -> List[Dict[str, Any]]:
    query = db.query(Task).filter(Task.site_id == cur.site.id)
    if mine or not _is_admin(cur):
        query = query.filter(Task.owner_id == cur.user.id)
    if kind is not None:
        query = query.filter(Task.kind == kind)
    if target_id is not None:
        query = query.filter(Task.target_id == target_id)
    return [task_dict(db, cur, task) for task in query.order_by(Task.id).all()]


def _load_task(db: Session, cur: Any, task_id: int) -> Task:
    task = db.get(Task, task_id)
    if task is None or task.site_id != cur.site.id:
        raise NotFound("not found")
    if not _is_admin(cur) and task.owner_id != cur.user.id:
        raise NotFound("not found")
    return task


def _valid_user_ids(value: Any) -> bool:
    return isinstance(value, list) and all(_integer(item) for item in value)


def _validate_custom_view(
    db: Session,
    cur: Any,
    workbook_id: int,
    custom_view_id: Any,
) -> None:
    if custom_view_id is None:
        return
    if not _integer(custom_view_id):
        raise BadInput("unknown custom view")

    custom_view = db.get(CustomView, custom_view_id)
    if (
        custom_view is None
        or custom_view.workbook_id != workbook_id
        or (
            custom_view.owner_id != cur.user.id
            and not bool(custom_view.shared)
        )
    ):
        raise BadInput("unknown custom view")


def _validate_params(
    db: Session,
    cur: Any,
    kind: str,
    target_id: int,
    raw: Any,
) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise BadInput("invalid params")
    params = dict(raw)

    if kind == "extract_refresh":
        mode = params.get("mode", "full")
        if mode not in ("full", "incremental"):
            raise BadInput("invalid extract mode")
        if mode == "incremental":
            key = params.get("key")
            if not isinstance(key, str) or not key:
                raise BadInput("incremental refresh requires params.key")
        params["mode"] = mode
        return params

    content = content_read.get_content(
        db, cur, content_common.KINDS["workbook"], target_id
    )
    sheets = content.get("sheets", {})
    if not isinstance(sheets, dict):
        sheets = {}

    if "userIds" in params and not _valid_user_ids(params["userIds"]):
        raise BadInput("invalid userIds")

    if kind == "subscription":
        dashboards = content.get("dashboards", {})
        if not isinstance(dashboards, dict):
            dashboards = {}
        view = params.get("view")
        if not isinstance(view, str) or (
            view not in sheets and view not in dashboards
        ):
            raise BadInput("invalid subscription view")

        fmt = params.get("format")
        if fmt not in _SUBSCRIPTION_FORMATS:
            raise BadInput("invalid subscription format")
        needed_capability = (
            "ExportData"
            if fmt in _DATA_SUBSCRIPTION_FORMATS
            else "ExportImage"
        )
        content_common.load_item(
            db,
            cur,
            content_common.KINDS["workbook"],
            target_id,
            need=needed_capability,
        )
        if fmt in _DATA_SUBSCRIPTION_FORMATS and view not in sheets:
            raise BadInput("data subscriptions require a sheet")

        _validate_custom_view(
            db,
            cur,
            target_id,
            params.get("customViewId"),
        )

        for field in ("subject", "message"):
            if field in params and not isinstance(params[field], str):
                raise BadInput("invalid subscription %s" % field)
        return params

    sheet = params.get("sheet")
    if not isinstance(sheet, str) or sheet not in sheets:
        raise BadInput("invalid alert sheet")
    for field in ("measure", "agg"):
        if not isinstance(params.get(field), str) or not params[field]:
            raise BadInput("invalid alert %s" % field)
    if params.get("op") not in _OPERATORS:
        raise BadInput("invalid alert operator")
    if not _number(params.get("threshold")):
        raise BadInput("invalid alert threshold")
    cooldown = params.get("cooldownMinutes", 60)
    if not _number(cooldown) or cooldown < 1:
        raise BadInput("invalid cooldownMinutes")
    params["cooldownMinutes"] = cooldown
    return params


def create_task(db: Session, cur: Any, body: Any) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise BadInput("invalid task")
    kind = body.get("kind")
    if not isinstance(kind, str) or kind not in _TARGETS:
        raise BadInput("invalid task kind")
    if body.get("targetType") != _TARGETS[kind]:
        raise BadInput("invalid targetType")
    target_id = body.get("targetId")
    if not _integer(target_id):
        raise BadInput("invalid targetId")

    _load_target(db, cur, kind, target_id)
    params = _validate_params(
        db, cur, kind, target_id, body.get("params", {})
    )
    schedule_id = _schedule_id(db, cur, body.get("scheduleId"))

    owner_id = cur.user.id
    if _is_admin(cur) and "ownerId" in body:
        owner_id = body["ownerId"]
        if not _integer(owner_id) or db.get(User, owner_id) is None:
            raise BadInput("invalid ownerId")

    if kind == "extract_refresh":
        _check_extract_origin(db, cur, target_id)

    task = scheduler.add_task(
        db,
        site_id=cur.site.id,
        kind=kind,
        target_type=_TARGETS[kind],
        target_id=target_id,
        params=params,
        owner_id=owner_id,
        schedule_id=schedule_id,
        enabled=True,
    )
    db.flush()
    audit.log_change(
        db, cur, "task", task.id, "created", _task_name(db, task)
    )
    return task_dict(db, cur, task)


def update_task(
    db: Session, cur: Any, task_id: int, body: Any
) -> Dict[str, Any]:
    task = _load_task(db, cur, task_id)
    if not isinstance(body, dict):
        raise BadInput("invalid task")

    enabled = task.enabled
    if "enabled" in body:
        if not isinstance(body["enabled"], bool):
            raise BadInput("invalid enabled")
        enabled = body["enabled"]

    schedule_id = task.schedule_id
    if "scheduleId" in body:
        schedule_id = _schedule_id(db, cur, body["scheduleId"])

    params = task.params
    if "params" in body:
        _load_target(db, cur, task.kind, task.target_id)
        params = _validate_params(
            db, cur, task.kind, task.target_id, body["params"]
        )

    if task.kind == "extract_refresh":
        _check_extract_origin(db, cur, task.target_id)

    task.enabled = enabled
    task.schedule_id = schedule_id
    if "params" in body:
        task.params = params
    db.flush()
    audit.log_change(
        db, cur, "task", task.id, "updated", _task_name(db, task)
    )
    return task_dict(db, cur, task)


def delete_task(db: Session, cur: Any, task_id: int) -> None:
    task = _load_task(db, cur, task_id)
    name = _task_name(db, task)
    db.delete(task)
    db.flush()
    audit.log_change(db, cur, "task", task_id, "deleted", name)


def _job_dict(job: JobRow) -> Dict[str, Any]:
    seconds = None
    if job.started_at is not None and job.finished_at is not None:
        seconds = (job.finished_at - job.started_at).total_seconds()
    return {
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


def run_task(db: Session, cur: Any, task_id: int) -> Dict[str, Any]:
    task = _load_task(db, cur, task_id)
    job = scheduler.run_task_now(db, task.id, cur.site.id)
    if job is None:
        raise NotFound("not found")
    audit.log_change(
        db, cur, "task", task.id, "run", _task_name(db, task)
    )
    return _job_dict(job)


def _load_job(db: Session, cur: Any, job_id: int) -> JobRow:
    job = db.get(JobRow, job_id)
    if job is None or job.site_id != cur.site.id:
        raise NotFound("not found")
    if not _is_admin(cur):
        if job.task_id is None and (job.payload or {}).get("requestedBy") == cur.user.id:
            return job                       # a refresh the caller started with Refresh Extracts…
        task = db.get(Task, job.task_id) if job.task_id is not None else None
        if (
            task is None
            or task.site_id != cur.site.id
            or task.owner_id != cur.user.id
        ):
            raise NotFound("not found")
    return job


def list_jobs(
    db: Session,
    cur: Any,
    status: Optional[str],
    kind: Optional[str],
    limit: Optional[int],
    offset: Optional[int],
) -> List[Dict[str, Any]]:
    limit = 100 if limit is None else limit
    offset = 0 if offset is None else offset
    if (
        not _integer(limit)
        or not _integer(offset)
        or limit < 0
        or offset < 0
    ):
        raise BadInput("invalid pagination")

    if _is_admin(cur):
        return queue.history(
            db, cur.site.id, status=status, kind=kind,
            limit=limit, offset=offset,
        )

    owned = {
        row[0]
        for row in db.query(Task.id)
        .filter(Task.site_id == cur.site.id, Task.owner_id == cur.user.id)
        .all()
    }
    if not owned:
        return []
    query = db.query(JobRow).filter(
        JobRow.site_id == cur.site.id, JobRow.task_id.in_(owned)
    )
    if status is not None:
        query = query.filter(JobRow.status == status)
    if kind is not None:
        query = query.filter(JobRow.kind == kind)
    jobs = (
        query.order_by(JobRow.created_at.desc(), JobRow.id.desc())
        .limit(limit)
        .offset(offset)
        .all()
    )
    return [_job_dict(job) for job in jobs]


def get_job(db: Session, cur: Any, job_id: int) -> Dict[str, Any]:
    return _job_dict(_load_job(db, cur, job_id))


def cancel_job(db: Session, cur: Any, job_id: int) -> Dict[str, Any]:
    job = _load_job(db, cur, job_id)
    if job.status != "queued":
        raise Conflict("job is not queued")
    if not queue.cancel(db, job.id, site_id=cur.site.id):
        raise Conflict("job is not queued")
    return _job_dict(job)


def extract_runs(
    db: Session, cur: Any, datasource_id: int
) -> List[Dict[str, Any]]:
    content_common.load_item(
        db, cur, content_common.KINDS["datasource"], datasource_id,
        need="Read",
    )
    records = stores.get_extract_store().runs(
        stores.extract_key(datasource_id)
    )
    result = []
    for record in reversed(records):
        data = record.to_dict()
        result.append(
            {
                "mode": data["mode"],
                "status": data["status"],
                "rows": data["rows"],
                "rowsAdded": data["rows_added"],
                "started": _extract_iso_utc(data["started"]),
                "finished": _extract_iso_utc(data["finished"]),
                "seconds": data["seconds"],
                "error": data.get("error"),
            }
        )
    return result


def refresh_datasource_now(
    db: Session, cur: Any, datasource_id: int, body: Any
) -> Dict[str, Any]:
    """Refresh Extracts…: queue an immediate extract refresh of a data source for a user who may write it."""
    content_common.load_item(
        db, cur, content_common.KINDS["datasource"], datasource_id,
        need="Write",
    )
    if not isinstance(body, dict):
        raise BadInput("invalid body")
    mode = body.get("mode", "full")
    if mode not in ("full", "incremental"):
        raise BadInput("mode must be full or incremental")
    key = body.get("key") or ""
    if not isinstance(key, str):
        raise BadInput("key must be text")
    key = key.strip()
    if mode == "incremental" and not key:
        raise BadInput("an incremental refresh needs a key column")
    params: Dict[str, Any] = {"mode": mode}
    if key:
        params["key"] = key
    job = queue.enqueue(
        db,
        "extract_refresh",
        {"targetType": "datasource", "targetId": datasource_id, "params": params, "requestedBy": cur.user.id},
        site_id=cur.site.id,
        priority=10,
    )
    events.log_event(
        db, cur.site.id, cur.user.id, action="task", item_type="datasource",
        item_id=datasource_id, detail={"change": "refresh now", "mode": mode},
    )
    return _job_dict(job)
