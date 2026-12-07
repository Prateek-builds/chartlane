# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Move data sources, workbooks, owners, permissions, and scheduler metadata."""
import json
from typing import Any, Dict, List, Optional, Tuple

from .dsmap import to_engine_description
from .mover_common import MoveContext, entry
from .chartlane_api import ChartLaneError


_ERRORS = (ChartLaneError, ValueError, OSError)
_LOCKED_PROJECTS = {"LockedToProject", "LockedToProjectWithoutNested"}
_SCHEDULER_DETAIL = "stored until the scheduler (M8) lands"
Log = List[Dict[str, Any]]


def _state_map(ctx: MoveContext, kind: str, dry_run: bool = False) -> Dict[str, Any]:
    if not dry_run:
        return ctx.state.id_map(kind)
    maps = ctx.state.get("idMap", {}) or {}
    return maps.get(kind, {}) or {}


def _item_name(item: Optional[Dict[str, Any]], item_id: str) -> str:
    return str(item.get("name") or item_id) if item else str(item_id)


def _analysis(ctx: MoveContext, kind: str, item_id: str) -> Dict[str, Any]:
    value = ctx.analysis.get(kind, {}).get(item_id, {})
    return value if isinstance(value, dict) else {}


def _missing_import(info: Dict[str, Any]) -> Optional[str]:
    error = info.get("error")
    if info.get("status") == "red" and error:
        return str(error)
    if not info.get("chartlanePath"):
        return str(error or "no imported ChartLane JSON")
    return None


def _read_import(path: str) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8") as handle:
        document = json.load(handle)
    if not isinstance(document, dict):
        raise ValueError("imported ChartLane JSON must be an object")
    return document


def _project_id(ctx: MoveContext, item: Dict[str, Any]) -> Any:
    tableau_id = item.get("projectId")
    chartlane_id = ctx.state.id_map("projects").get(tableau_id)
    if chartlane_id is None:
        raise ValueError("no ChartLane project for %s" % tableau_id)
    return chartlane_id


def _published_id(result: Dict[str, Any]) -> Any:
    for key in ("id", "workbookId", "datasourceId"):
        if result.get(key) is not None:
            return result[key]
    for key in ("item", "workbook", "datasource"):
        nested = result.get(key)
        if isinstance(nested, dict) and nested.get("id") is not None:
            return nested["id"]
    raise ValueError("ChartLane publish returned no id")


def _assign_owner(
    ctx: MoveContext,
    kind: str,
    item: Dict[str, Any],
    chartlane_id: Any,
    log: Log,
) -> None:
    tableau_id = item.get("id")
    name = _item_name(item, str(tableau_id))
    if ctx.options.get("dry_run"):
        log.append(entry("owner", kind, name, "planned", tableau_id=tableau_id,
                         chartlane_id=chartlane_id))
        return
    try:
        tableau_owner = item.get("ownerId")
        owner_id = ctx.state.id_map("users").get(tableau_owner)
        if owner_id is None:
            ctx.state.append("pendingOwners", {
                "kind": kind,
                "chartlaneId": chartlane_id,
                "tableauOwner": tableau_owner,
            })
            log.append(entry(
                "owner", kind, name, "skipped",
                "no ChartLane user for %s" % tableau_owner,
                tableau_id=tableau_id, chartlane_id=chartlane_id,
            ))
            return
        ctx.chartlane.set_owner(kind, chartlane_id, owner_id)
    except _ERRORS as exc:
        log.append(entry("owner", kind, name, "error", str(exc),
                         tableau_id=tableau_id, chartlane_id=chartlane_id))
        return
    log.append(entry("owner", kind, name, "done", tableau_id=tableau_id,
                     chartlane_id=chartlane_id))


def assign_owners(ctx: MoveContext, log: Log) -> None:
    """Assign any moved owners not already handled by the content movers."""
    if ctx.options.get("dry_run"):
        return
    seen = {
        (record.get("kind"), record.get("tableauId"))
        for record in log if record.get("step") == "owner"
    }
    for kind, map_kind in (("datasource", "datasources"), ("workbook", "workbooks")):
        for tableau_id, chartlane_id in list(ctx.state.id_map(map_kind).items()):
            if (kind, tableau_id) in seen:
                continue
            item = ctx.ds(tableau_id) if kind == "datasource" else ctx.wb(tableau_id)
            if item is None:
                log.append(entry("owner", kind, str(tableau_id), "error",
                                 "item is not in the inventory",
                                 tableau_id=tableau_id, chartlane_id=chartlane_id))
                continue
            _assign_owner(ctx, kind, item, chartlane_id, log)


def move_datasources(ctx: MoveContext, wave: Dict[str, Any], log: Log) -> None:
    dry_run = bool(ctx.options.get("dry_run"))
    for tableau_id in wave.get("datasources", []) or []:
        item = ctx.ds(tableau_id)
        name = _item_name(item, tableau_id)
        try:
            if item is None:
                raise ValueError("data source %s is not in the inventory" % tableau_id)
            reason = _missing_import(_analysis(ctx, "datasources", tableau_id))
            if reason is not None:
                log.append(entry("datasource", "datasource", name, "skipped", reason,
                                 tableau_id=tableau_id))
                continue
            if dry_run:
                log.append(entry("datasource", "datasource", name, "planned",
                                 tableau_id=tableau_id))
                _assign_owner(ctx, "datasource", item, None, log)
                continue

            document = _read_import(_analysis(ctx, "datasources", tableau_id)["chartlanePath"])
            sources = document.get("datasources")
            if isinstance(sources, list) and sources and isinstance(sources[0], dict):
                importer = sources[0]
            elif isinstance(document.get("datasource"), dict):
                importer = document["datasource"]
            elif isinstance(document.get("connection"), dict) or document.get("extract") is not None:
                importer = document
            else:
                raise ValueError("imported data source JSON has no datasource")
            calcs = document.get("calcs")
            if calcs is None:
                calcs = document.get("calculations") or []
            engine = to_engine_description(importer, calcs, document.get("parameters") or [])
            if ctx.tableau is not None:
                from .mover_connections import complete_description
                engine = complete_description(ctx.tableau, item.get("id"), engine)      # fill host/port from REST when the file lacks them
            content = {"datasource": engine, "importer": importer, "calcs": calcs}
            result = ctx.chartlane.publish(
                "datasource", _project_id(ctx, item), name, content,
                connectionType=engine["kind"],
                overwrite=bool(ctx.options.get("overwrite", True)),
            )
            chartlane_id = _published_id(result)
            ctx.state.id_map("datasources")[tableau_id] = chartlane_id
            certified = item.get("certified", item.get("isCertified", False))
            if certified:
                ctx.chartlane.certify(chartlane_id, True, "certified in Tableau; migrated to ChartLane")
        except _ERRORS as exc:
            log.append(entry("datasource", "datasource", name, "error", str(exc),
                             tableau_id=tableau_id))
            continue
        log.append(entry("datasource", "datasource", name, "done",
                         tableau_id=tableau_id, chartlane_id=chartlane_id))
        _assign_owner(ctx, "datasource", item, chartlane_id, log)


def _resolve_published(
    ctx: MoveContext,
    document: Dict[str, Any],
    workbook: Dict[str, Any],
    log: Log,
) -> None:
    by_url = {
        str(source.get("contentUrl") or "").casefold(): source.get("id")
        for source in ctx.inventory.get("datasources", [])
    }
    moved = ctx.state.id_map("datasources")
    for source in document.get("datasources", []) or []:
        if not isinstance(source, dict) or not isinstance(source.get("published"), dict):
            continue
        published = source["published"]
        published_name = published.get("name") or ""
        tableau_ds = by_url.get(str(published_name).casefold())
        chartlane_ds = moved.get(tableau_ds) if tableau_ds is not None else None
        if chartlane_ds is None:
            log.append(entry(
                "workbook", "workbook", _item_name(workbook, str(workbook.get("id"))),
                "skipped", "no ChartLane data source for %s" % published_name,
                tableau_id=workbook.get("id"),
            ))
            continue
        source["published"] = {"id": chartlane_ds, "name": published_name}


def move_workbooks(ctx: MoveContext, wave: Dict[str, Any], log: Log) -> None:
    dry_run = bool(ctx.options.get("dry_run"))
    for tableau_id in wave.get("workbooks", []) or []:
        item = ctx.wb(tableau_id)
        name = _item_name(item, tableau_id)
        try:
            if item is None:
                raise ValueError("workbook %s is not in the inventory" % tableau_id)
            info = _analysis(ctx, "workbooks", tableau_id)
            reason = _missing_import(info)
            if reason is not None:
                log.append(entry("workbook", "workbook", name, "skipped", reason,
                                 tableau_id=tableau_id))
                continue
            if dry_run:
                log.append(entry("workbook", "workbook", name, "planned",
                                 tableau_id=tableau_id))
                _assign_owner(ctx, "workbook", item, None, log)
                continue

            document = _read_import(info["chartlanePath"])
            _resolve_published(ctx, document, item, log)
            result = ctx.chartlane.publish(
                "workbook", _project_id(ctx, item), name, document,
                tags=item.get("tags") or [],
                description=item.get("description") or "",
                comment="migrated from Tableau",
                overwrite=bool(ctx.options.get("overwrite", True)),
            )
            chartlane_id = _published_id(result)
            ctx.state.id_map("workbooks")[tableau_id] = chartlane_id
        except _ERRORS as exc:
            log.append(entry("workbook", "workbook", name, "error", str(exc),
                             tableau_id=tableau_id))
            continue
        log.append(entry("workbook", "workbook", name, "done",
                         tableau_id=tableau_id, chartlane_id=chartlane_id))
        _assign_owner(ctx, "workbook", item, chartlane_id, log)


def apply_item_permissions(
    ctx: MoveContext,
    kind: str,
    tableau_item: Dict[str, Any],
    chartlane_id: Any,
    log: Log,
) -> None:
    dry_run = bool(ctx.options.get("dry_run"))
    tableau_id = tableau_item.get("id")
    name = _item_name(tableau_item, str(tableau_id))
    users = _state_map(ctx, "users", dry_run)
    groups = _state_map(ctx, "groups", dry_run)
    chartlane_users: Optional[Dict[str, Any]] = None
    mapped_rules: List[Dict[str, Any]] = []
    try:
        for rule in tableau_item.get("permissions", []) or []:
            grantee_type = rule.get("granteeType")
            grantee_id = rule.get("granteeId")
            mapped_id = groups.get(grantee_id) if grantee_type == "group" else users.get(grantee_id)
            if grantee_type == "user" and mapped_id is None:
                source_user = ctx.user(grantee_id)
                if source_user:
                    if chartlane_users is None:
                        chartlane_users = ctx.chartlane_user_map()
                    mapped_id = chartlane_users.get(str(source_user.get("name") or "").lower())
            if mapped_id is None:
                log.append(entry(
                    "permissions", kind, name, "skipped",
                    "no ChartLane user for %s" % grantee_id,
                    tableau_id=tableau_id, chartlane_id=chartlane_id,
                ))
                continue
            capabilities = {
                capability: "allow" if str(mode).lower() == "allow" else "deny"
                for capability, mode in (rule.get("capabilities") or {}).items()
            }
            mapped_rules.append({
                "granteeType": grantee_type,
                "granteeId": mapped_id,
                "capabilities": capabilities,
            })

        project = ctx.project(tableau_item.get("projectId")) or {}
        if project.get("contentPermissions") in _LOCKED_PROJECTS:
            log.append(entry("permissions", kind, name, "skipped", "project is locked",
                             tableau_id=tableau_id, chartlane_id=chartlane_id))
            return
        if dry_run:
            log.append(entry("permissions", kind, name, "planned",
                             tableau_id=tableau_id, chartlane_id=chartlane_id))
            return
        ctx.chartlane.set_permissions(kind, chartlane_id, mapped_rules)
    except _ERRORS as exc:
        log.append(entry("permissions", kind, name, "error", str(exc),
                         tableau_id=tableau_id, chartlane_id=chartlane_id))
        return
    log.append(entry("permissions", kind, name, "done",
                     tableau_id=tableau_id, chartlane_id=chartlane_id))


def _merge_records(existing: Any, new_records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    merged: Dict[str, Dict[str, Any]] = {}
    old_records = existing if isinstance(existing, list) else []
    for record in old_records + new_records:
        if isinstance(record, dict) and isinstance(record.get("tableau"), dict):
            merged[str(record["tableau"].get("id"))] = record
    return list(merged.values())


def store_schedules(ctx: MoveContext, wave: Dict[str, Any], log: Log) -> None:
    dry_run = bool(ctx.options.get("dry_run"))
    if dry_run:
        moved_wb = {item_id: None for item_id in wave.get("workbooks", []) or []}
        moved_ds = {item_id: None for item_id in wave.get("datasources", []) or []}
    else:
        wb_ids = ctx.state.id_map("workbooks")
        ds_ids = ctx.state.id_map("datasources")
        moved_wb = {item_id: wb_ids[item_id] for item_id in wave.get("workbooks", []) or []
                    if item_id in wb_ids}
        moved_ds = {item_id: ds_ids[item_id] for item_id in wave.get("datasources", []) or []
                    if item_id in ds_ids}
    users = _state_map(ctx, "users", dry_run)
    referenced_schedules = set()
    task_records: List[Dict[str, Any]] = []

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
        task_records.append(record)
        if task.get("scheduleId") is not None:
            referenced_schedules.add(task.get("scheduleId"))

    views: Dict[str, Tuple[str, str]] = {}
    for workbook in ctx.inventory.get("workbooks", []) or []:
        for view in workbook.get("views", []) or []:
            views[str(view.get("id"))] = (workbook.get("id"), view.get("name"))

    subscription_records: List[Dict[str, Any]] = []
    for subscription in ctx.inventory.get("subscriptions", []) or []:
        try:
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
            subscription_records.append(record)
            if subscription.get("scheduleId") is not None:
                referenced_schedules.add(subscription.get("scheduleId"))
        except _ERRORS as exc:
            log.append(entry("subscription", "subscription",
                             str(subscription.get("subject") or subscription.get("id")),
                             "error", str(exc), tableau_id=subscription.get("id")))

    schedule_records = [
        {"tableau": schedule}
        for schedule in ctx.inventory.get("schedules", []) or []
        if schedule.get("id") in referenced_schedules
    ]
    collections = (
        ("schedules", "schedule", "schedule", schedule_records),
        ("extractTasks", "schedule", "extractTask", task_records),
        ("subscriptions", "subscription", "subscription", subscription_records),
    )
    for state_key, step, record_kind, records in collections:
        if not dry_run:
            try:
                ctx.state.set(state_key, _merge_records(ctx.state.get(state_key), records))
            except _ERRORS as exc:
                log.append(entry(step, record_kind, state_key, "error", str(exc)))
                continue
        for record in records:
            tableau = record["tableau"]
            chartlane_id = record.get("chartlaneWorkbookId", record.get("chartlaneDatasourceId"))
            log.append(entry(
                step, record_kind,
                str(tableau.get("name") or tableau.get("subject") or tableau.get("id")),
                "planned" if dry_run else "done", _SCHEDULER_DETAIL,
                tableau_id=tableau.get("id"), chartlane_id=chartlane_id,
            ))
