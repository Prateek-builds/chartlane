# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Collect a complete, failure-tolerant inventory of a Tableau site."""
from typing import Any, Callable, Dict, List

from .tableau_rest import TableauClient, TableauError


def _safe_call(owner: Dict[str, Any], call: Callable[[], Any], fallback: Any) -> Any:
    """Run one inventory sub-call, recording a Tableau failure on its owner."""
    try:
        return call()
    except TableauError as exc:
        owner.setdefault("errors", []).append(exc.message)
        return fallback


def _project_paths(projects: List[Dict[str, Any]]) -> Dict[Any, str]:
    by_id = {project.get("id"): project for project in projects}
    paths: Dict[Any, str] = {}
    for project in projects:
        names: List[str] = []
        seen = set()
        current = project
        while current is not None and current.get("id") not in seen:
            seen.add(current.get("id"))
            names.append(current.get("name") or "")
            current = by_id.get(current.get("parentId"))
        paths[project.get("id")] = "/".join(reversed(names))
    return paths


def _view_total(views: List[Dict[str, Any]]) -> int:
    return sum(int(view.get("viewCount") or 0) for view in views)


def collect_inventory(
    client: TableauClient, with_permissions: bool = True, with_usage: bool = True
) -> Dict[str, Any]:
    """Collect the source site, retaining per-item errors instead of aborting."""
    inventory: Dict[str, Any] = {
        "site": {
            "id": client.site_id,
            "contentUrl": client.site_content_url or "",
        }
    }

    users: List[Dict[str, Any]] = _safe_call(inventory, client.users, [])
    project_rows: List[Dict[str, Any]] = _safe_call(inventory, client.projects, [])
    workbook_rows: List[Dict[str, Any]] = _safe_call(inventory, client.workbooks, [])
    datasource_rows: List[Dict[str, Any]] = _safe_call(
        inventory, client.datasources, []
    )
    group_rows: List[Dict[str, Any]] = _safe_call(inventory, client.groups, [])

    groups: List[Dict[str, Any]] = []
    for row in group_rows:
        group = dict(row)
        group_id = group.get("id")
        members = _safe_call(
            group, lambda: client.group_users(group_id), []
        )
        group["userIds"] = [member.get("id") for member in members]
        groups.append(group)

    paths = _project_paths(project_rows)
    projects: List[Dict[str, Any]] = []
    for row in project_rows:
        project = dict(row)
        project_id = project.get("id")
        project["path"] = paths.get(project_id, "")
        project["permissions"] = []
        project["defaultPermissions"] = {"workbooks": [], "datasources": []}
        if with_permissions:
            project["permissions"] = _safe_call(
                project,
                lambda: client.permissions("projects", project_id),
                [],
            )
            for kind in ("workbooks", "datasources"):
                project["defaultPermissions"][kind] = _safe_call(
                    project,
                    lambda kind=kind: client.default_permissions(project_id, kind),
                    [],
                )
        projects.append(project)

    owner_names = {user.get("id"): user.get("name") or "" for user in users}
    workbooks: List[Dict[str, Any]] = []
    for row in workbook_rows:
        workbook = dict(row)
        workbook_id = workbook.get("id")
        workbook["projectPath"] = paths.get(workbook.get("projectId"), "")
        workbook["ownerName"] = owner_names.get(workbook.get("ownerId"), "")
        workbook["views"] = []
        workbook["viewCount"] = 0
        workbook["permissions"] = []
        if with_usage:
            views = _safe_call(
                workbook, lambda: client.views(workbook_id), []
            )
            workbook["views"] = views
            workbook["viewCount"] = _view_total(views)
        if with_permissions:
            workbook["permissions"] = _safe_call(
                workbook,
                lambda: client.permissions("workbooks", workbook_id),
                [],
            )
        workbooks.append(workbook)

    datasources: List[Dict[str, Any]] = []
    for row in datasource_rows:
        datasource = dict(row)
        datasource_id = datasource.get("id")
        datasource["projectPath"] = paths.get(datasource.get("projectId"), "")
        datasource["ownerName"] = owner_names.get(datasource.get("ownerId"), "")
        datasource["permissions"] = []
        if with_permissions:
            datasource["permissions"] = _safe_call(
                datasource,
                lambda: client.permissions("datasources", datasource_id),
                [],
            )
        datasources.append(datasource)

    schedules = _safe_call(inventory, client.schedules, [])
    extract_tasks = _safe_call(inventory, client.extract_tasks, [])
    subscriptions = _safe_call(inventory, client.subscriptions, [])

    inventory.update(
        {
            "users": users,
            "groups": groups,
            "projects": projects,
            "workbooks": workbooks,
            "datasources": datasources,
            "schedules": schedules,
            "extractTasks": extract_tasks,
            "subscriptions": subscriptions,
            "counts": {
                "projects": len(projects),
                "workbooks": len(workbooks),
                "datasources": len(datasources),
                "users": len(users),
                "groups": len(groups),
                "views": sum(len(workbook["views"]) for workbook in workbooks),
            },
        }
    )
    return inventory
