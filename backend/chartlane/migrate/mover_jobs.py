# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Create ChartLane schedules, extract refreshes, and subscriptions for a wave."""
from typing import Any, Dict, List, Optional, Set, Tuple

from .mover_common import MoveContext, entry
from .chartlane_api import ChartLaneError


_ERRORS = (ChartLaneError, ValueError, OSError)
Log = List[Dict[str, Any]]
Records = Dict[str, List[Dict[str, Any]]]


def _key(value: Any) -> Optional[str]:
    return None if value is None else str(value)


def _list(value: Any) -> List[Any]:
    return value if isinstance(value, list) else []


def _object_id(result: Any, kind: str) -> Any:
    if isinstance(result, dict):
        for key in ("id", kind + "Id"):
            if result.get(key) is not None:
                return result[key]
        nested = result.get(kind)
        if isinstance(nested, dict) and nested.get("id") is not None:
            return nested["id"]
    raise ValueError("ChartLane %s returned no id" % kind)


def _intervals(schedule: Dict[str, Any]) -> List[Dict[str, Any]]:
    intervals = schedule.get("intervals")
    if intervals is None:
        details = schedule.get("frequencyDetails") or {}
        intervals = details.get("intervals") if isinstance(details, dict) else None
    if isinstance(intervals, dict):
        intervals = intervals.get("interval")
    if isinstance(intervals, dict):
        intervals = [intervals]
    return [item for item in _list(intervals) if isinstance(item, dict)]


def _start(schedule: Dict[str, Any]) -> Tuple[str, int]:
    value = schedule.get("start")
    if value is None:
        details = schedule.get("frequencyDetails") or {}
        value = details.get("start") if isinstance(details, dict) else None
    text = str(value or "00:00:00")
    parts = text.split(":")
    try:
        hour, minute = int(parts[0]), int(parts[1])
    except (ValueError, TypeError, IndexError):
        raise ValueError("invalid schedule start %s" % text)
    if not 0 <= hour <= 23 or not 0 <= minute <= 59:
        raise ValueError("invalid schedule start %s" % text)
    return "%02d:%02d" % (hour, minute), minute


def _schedule_body(ctx: MoveContext, schedule: Dict[str, Any]) -> Dict[str, Any]:
    name = schedule.get("name")
    if not name:
        raise ValueError("schedule has no name")
    frequency = str(schedule.get("frequency") or "").strip().lower()
    if frequency not in ("hourly", "daily", "weekly", "monthly"):
        raise ValueError("unsupported schedule frequency %s" % schedule.get("frequency"))
    time_of_day, minute = _start(schedule)
    body: Dict[str, Any] = {
        "name": str(name),
        "frequency": frequency,
        "timezone": ctx.options.get("timezone", "UTC"),
        "timeOfDay": time_of_day,
        "enabled": schedule.get("state") == "Active",
    }
    intervals = _intervals(schedule)
    first = intervals[0] if intervals else {}
    if frequency == "hourly":
        hours = first.get("hours")
        body["minute"] = minute
        body["intervalHours"] = 1 if hours in (None, "") else int(hours)
    elif frequency == "weekly":
        names = {
            "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3,
            "friday": 4, "saturday": 5, "sunday": 6,
        }
        days: List[int] = []
        for interval in intervals:
            value = interval.get("weekDay")
            if value is None:
                continue
            day = names.get(str(value).strip().lower())
            if day is None:
                raise ValueError("unknown schedule weekday %s" % value)
            if day not in days:
                days.append(day)
        body["weekdays"] = days or [0]
    elif frequency == "monthly":
        day = first.get("monthDay")
        body["dayOfMonth"] = 1 if day in (None, "") else int(day)
    return body


def _inventory_records(
    ctx: MoveContext,
    moved_wb: Dict[str, Any],
    moved_ds: Dict[str, Any],
    users: Dict[str, Any],
) -> Records:
    """Reconstruct records in dry-run mode, when store_schedules saves nothing."""
    tasks: List[Dict[str, Any]] = []
    subscriptions: List[Dict[str, Any]] = []
    referenced: Set[Optional[str]] = set()
    for task in ctx.inventory.get("extractTasks", []) or []:
        workbook_id = task.get("workbookId")
        datasource_id = task.get("datasourceId")
        if workbook_id not in moved_wb and datasource_id not in moved_ds:
            continue
        record: Dict[str, Any] = {"tableau": task}
        if workbook_id in moved_wb:
            record["chartlaneWorkbookId"] = moved_wb[workbook_id]
        if datasource_id in moved_ds:
            record["chartlaneDatasourceId"] = moved_ds[datasource_id]
        tasks.append(record)
        referenced.add(_key(task.get("scheduleId")))

    views: Dict[str, Tuple[Any, Any]] = {}
    for workbook in ctx.inventory.get("workbooks", []) or []:
        for view in workbook.get("views", []) or []:
            views[str(view.get("id"))] = (workbook.get("id"), view.get("name"))
    for subscription in ctx.inventory.get("subscriptions", []) or []:
        content_type = str(subscription.get("contentType") or "").lower()
        content_id = subscription.get("contentId")
        record = {"tableau": subscription,
                  "chartlaneUserId": users.get(subscription.get("userId"))}
        if content_type == "workbook" and content_id in moved_wb:
            record["chartlaneWorkbookId"] = moved_wb[content_id]
        elif content_type == "view" and str(content_id) in views:
            workbook_id, view_name = views[str(content_id)]
            if workbook_id not in moved_wb:
                continue
            record["chartlaneWorkbookId"] = moved_wb[workbook_id]
            record["chartlaneViewName"] = view_name
        else:
            continue
        subscriptions.append(record)
        referenced.add(_key(subscription.get("scheduleId")))
    referenced.discard(None)
    schedules = [
        {"tableau": schedule}
        for schedule in ctx.inventory.get("schedules", []) or []
        if _key(schedule.get("id")) in referenced
    ]
    return {"schedules": schedules, "extractTasks": tasks,
            "subscriptions": subscriptions}


def _records(ctx: MoveContext, wave: Dict[str, Any], dry_run: bool) -> Records:
    if dry_run:
        maps = ctx.state.get("idMap", {}) or {}
        wb_map = maps.get("workbooks", {}) or {}
        ds_map = maps.get("datasources", {}) or {}
        users = maps.get("users", {}) or {}
    else:
        wb_map = ctx.state.id_map("workbooks")
        ds_map = ctx.state.id_map("datasources")
        users = ctx.state.id_map("users")
    workbook_ids = list(wave.get("workbooks", []) or [])
    datasource_ids = list(wave.get("datasources", []) or [])
    moved_wb = {
        item_id: wb_map.get(item_id) for item_id in workbook_ids
        if dry_run or wb_map.get(item_id) is not None
    }
    moved_ds = {
        item_id: ds_map.get(item_id) for item_id in datasource_ids
        if dry_run or ds_map.get(item_id) is not None
    }
    if dry_run:
        return _inventory_records(ctx, moved_wb, moved_ds, users)

    chartlane_wb = {_key(value) for value in moved_wb.values() if value is not None}
    chartlane_ds = {_key(value) for value in moved_ds.values() if value is not None}

    def valid(record: Any) -> bool:
        return isinstance(record, dict) and isinstance(record.get("tableau"), dict)

    tasks = []
    for record in _list(ctx.state.get("extractTasks")):
        if not valid(record):
            continue
        if (_key(record.get("chartlaneWorkbookId")) in chartlane_wb
                or _key(record.get("chartlaneDatasourceId")) in chartlane_ds):
            tasks.append(record)
    subscriptions = [
        record for record in _list(ctx.state.get("subscriptions"))
        if valid(record) and _key(record.get("chartlaneWorkbookId")) in chartlane_wb
    ]
    referenced = {
        _key(record["tableau"].get("scheduleId"))
        for record in tasks + subscriptions
        if record["tableau"].get("scheduleId") is not None
    }
    schedules = [
        record for record in _list(ctx.state.get("schedules"))
        if valid(record) and _key(record["tableau"].get("id")) in referenced
    ]
    return {"schedules": schedules, "extractTasks": tasks,
            "subscriptions": subscriptions}


def _mapped_schedule(schedule_ids: Dict[str, Any], tableau_id: Any) -> Any:
    schedule_id = schedule_ids.get(_key(tableau_id))
    if schedule_id is None:
        raise ValueError("no ChartLane schedule for %s" % tableau_id)
    return schedule_id


def _remember_task(ctx: MoveContext, tableau_id: Any, chartlane_id: Any) -> None:
    created = ctx.state.get("createdTasks", {}) or {}
    if not isinstance(created, dict):
        created = {}
    created[str(tableau_id)] = chartlane_id
    ctx.state.set("createdTasks", created)


def _ensure_task(
    ctx: MoveContext,
    dry_run: bool,
    body: Dict[str, Any],
    step: str,
    log_kind: str,
    name: str,
    tableau_id: Any,
    note: str,
    log: Log,
) -> None:
    if dry_run:
        log.append(entry(step, log_kind, name, "planned", note,
                         tableau_id=tableau_id))
        return
    try:
        if tableau_id is None:
            raise ValueError("task has no Tableau id")
        target_id = body.get("targetId")
        if target_id is None:
            raise ValueError("task has no ChartLane target")
        schedule_id = body.get("scheduleId")
        if schedule_id is None:
            raise ValueError("task has no ChartLane schedule")
        kind = body["kind"]
        existing = ctx.chartlane.tasks(kind=kind, target_id=target_id)
        found = next((
            task for task in existing
            if isinstance(task, dict)
            and task.get("kind") == kind
            and _key(task.get("targetId")) == _key(target_id)
            and _key(task.get("scheduleId")) == _key(schedule_id)
        ), None)
        if found is None:
            chartlane_id = _object_id(ctx.chartlane.create_task(body), "task")
            detail = note or "created ChartLane task"
        else:
            chartlane_id = _object_id(found, "task")
            detail = (note + "; " if note else "") + "reused existing ChartLane task"
        _remember_task(ctx, tableau_id, chartlane_id)
    except _ERRORS as exc:
        log.append(entry(step, log_kind, name, "error", str(exc),
                         tableau_id=tableau_id))
        return
    log.append(entry(step, log_kind, name, "done", detail,
                     tableau_id=tableau_id, chartlane_id=chartlane_id))


def _subscription_view(ctx: MoveContext, record: Dict[str, Any]) -> str:
    if record.get("chartlaneViewName"):
        return str(record["chartlaneViewName"])
    subscription = record["tableau"]
    content_type = str(subscription.get("contentType") or "").lower()
    content_id = subscription.get("contentId")
    workbook = ctx.wb(content_id) if content_type == "workbook" else None
    if workbook is None and content_type == "view":
        for candidate in ctx.inventory.get("workbooks", []) or []:
            if any(str(view.get("id")) == str(content_id)
                   for view in candidate.get("views", []) or []):
                workbook = candidate
                break
    if workbook is None:
        maps = ctx.state.get("idMap", {}) or {}
        for tableau_id, chartlane_id in (maps.get("workbooks", {}) or {}).items():
            if _key(chartlane_id) == _key(record.get("chartlaneWorkbookId")):
                workbook = ctx.wb(tableau_id)
                break
    views = (workbook or {}).get("views", []) or []
    if views and isinstance(views[0], dict) and views[0].get("name"):
        return str(views[0]["name"])
    raise ValueError("no workbook view for subscription %s" % subscription.get("id"))


def _mark_pending(ctx: MoveContext, record: Dict[str, Any]) -> None:
    tableau_id = record["tableau"].get("id")
    pending = ctx.state.get("pendingSubscriptions", []) or []
    for old in _list(pending):
        if (isinstance(old, dict) and isinstance(old.get("tableau"), dict)
                and old["tableau"].get("id") == tableau_id):
            return
    ctx.state.append("pendingSubscriptions", record)


def create_jobs(ctx: MoveContext, wave: Dict[str, Any], log: Log) -> None:
    """Materialise this wave's stored scheduler metadata in ChartLane."""
    if not ctx.options.get("create_jobs", True):
        return
    dry_run = bool(ctx.options.get("dry_run"))
    records = _records(ctx, wave, dry_run)
    if not any(records.values()):
        return

    existing_by_name: Dict[str, Dict[str, Any]] = {}
    if not dry_run:
        try:
            existing = ctx.chartlane.schedules()
            existing_by_name = {
                str(schedule.get("name")): schedule
                for schedule in existing
                if isinstance(schedule, dict) and schedule.get("name") is not None
            }
        except ChartLaneError as exc:
            status = "skipped" if exc.status == 404 else "error"
            detail = "ChartLane has no scheduler" if exc.status == 404 else str(exc)
            log.append(entry("schedule", "schedule", "schedules", status, detail))
            return
        except (ValueError, OSError) as exc:
            log.append(entry("schedule", "schedule", "schedules", "error", str(exc)))
            return

    schedule_ids: Dict[str, Any] = {}
    for record in records["schedules"]:
        tableau = record["tableau"]
        tableau_id = tableau.get("id")
        name = str(tableau.get("name") or tableau_id)
        try:
            if tableau_id is None:
                raise ValueError("schedule has no Tableau id")
            body = _schedule_body(ctx, tableau)
            if dry_run:
                log.append(entry("schedule", "schedule", name, "planned",
                                 tableau_id=tableau_id))
                continue
            old = existing_by_name.get(str(body["name"]))
            if old is None:
                chartlane_id = _object_id(ctx.chartlane.create_schedule(body), "schedule")
                existing_by_name[str(body["name"])] = {"id": chartlane_id}
                detail = "created ChartLane schedule"
            else:
                chartlane_id = _object_id(old, "schedule")
                detail = "reused existing ChartLane schedule"
            schedule_ids[_key(tableau_id)] = chartlane_id
            ctx.state.id_map("schedules")[tableau_id] = chartlane_id
        except _ERRORS as exc:
            log.append(entry("schedule", "schedule", name, "error", str(exc),
                             tableau_id=tableau_id))
            continue
        log.append(entry("schedule", "schedule", name, "done", detail,
                         tableau_id=tableau_id, chartlane_id=chartlane_id))

    for record in records["extractTasks"]:
        tableau = record["tableau"]
        tableau_id = tableau.get("id")
        name = str(tableau_id or "extract task")
        datasource_id = record.get("chartlaneDatasourceId")
        workbook_id = record.get("chartlaneWorkbookId")
        has_datasource = datasource_id is not None or (
            dry_run and "chartlaneDatasourceId" in record)
        has_workbook = workbook_id is not None or (
            dry_run and "chartlaneWorkbookId" in record)
        if not has_datasource and has_workbook:
            log.append(entry(
                "schedule", "extract task", name, "skipped",
                "embedded workbook extract: ChartLane refreshes published data sources only "
                "(publish the data source)",
                tableau_id=tableau_id, chartlane_id=workbook_id,
            ))
            continue
        if not has_datasource:
            log.append(entry("schedule", "extract task", name, "error",
                             "extract task has no moved target",
                             tableau_id=tableau_id))
            continue
        incremental = str(tableau.get("type") or "").lower() == "incrementalrefresh"
        note, params = "", {}                    # no params: the data source's own extract block (mode/key) decides
        if incremental:
            try:
                block = (ctx.chartlane.http.get("/api/server/datasources/%s/content" % datasource_id).json().get("datasource") or {}).get("extract") or {}
            except Exception:  # noqa: BLE001 - dry run or unreadable content: fall back to full
                block = {}
            if block.get("mode") == "incremental" and block.get("key"):
                params = {"mode": "incremental", "key": block["key"]}
            else:
                note = "incremental needs a key: using full refresh"
        try:
            schedule_id = None if dry_run else _mapped_schedule(
                schedule_ids, tableau.get("scheduleId"))
            body = {
                "kind": "extract_refresh",
                "targetType": "datasource",
                "targetId": datasource_id,
                "params": params,
                "scheduleId": schedule_id,
            }
        except _ERRORS as exc:
            log.append(entry("schedule", "extract task", name, "error", str(exc),
                             tableau_id=tableau_id))
            continue
        _ensure_task(ctx, dry_run, body, "schedule", "extract task", name,
                     tableau_id, note, log)

    for record in records["subscriptions"]:
        tableau = record["tableau"]
        tableau_id = tableau.get("id")
        name = str(tableau.get("subject") or tableau_id)
        workbook_id = record.get("chartlaneWorkbookId")
        user_id = record.get("chartlaneUserId")
        if user_id is None:
            if not dry_run:
                try:
                    _mark_pending(ctx, record)
                except _ERRORS as exc:
                    log.append(entry("subscription", "subscription", name, "error",
                                     str(exc), tableau_id=tableau_id,
                                     chartlane_id=workbook_id))
                    continue
            log.append(entry("subscription", "subscription", name, "skipped",
                             "subscriber has no ChartLane user", tableau_id=tableau_id,
                             chartlane_id=workbook_id))
            continue
        try:
            schedule_id = None if dry_run else _mapped_schedule(
                schedule_ids, tableau.get("scheduleId"))
            body = {
                "kind": "subscription",
                "targetType": "workbook",
                "targetId": workbook_id,
                "ownerId": user_id,
                "params": {
                    "view": _subscription_view(ctx, record),
                    "format": "pdf" if tableau.get("attachPdf") else "png",
                    "subject": tableau.get("subject") or "",
                    "message": tableau.get("message") or "",
                },
                "scheduleId": schedule_id,
            }
        except _ERRORS as exc:
            log.append(entry("subscription", "subscription", name, "error", str(exc),
                             tableau_id=tableau_id, chartlane_id=workbook_id))
            continue
        _ensure_task(ctx, dry_run, body, "subscription", "subscription", name,
                     tableau_id, "", log)
