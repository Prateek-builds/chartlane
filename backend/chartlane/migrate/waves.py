# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Deterministic, non-mutating migration wave planning."""
import json
from typing import Any, Dict, List, Optional, Tuple

_COLOURS = ("green", "amber", "red")
_RANK = {colour: index for index, colour in enumerate(_COLOURS)}


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _colour(entry: Dict[str, Any]) -> str:
    status = str(entry.get("status") or "red").lower()
    return status if status in _RANK else "red"


def _project_index(
    projects: List[Dict[str, Any]],
) -> Tuple[Dict[Any, Dict[str, Any]], Dict[Any, str]]:
    by_id = {p.get("id"): p for p in projects if p.get("id") is not None}

    def calculate(project_id: Any) -> str:
        project = by_id.get(project_id)
        if project is None:
            return str(project_id)
        if project.get("path"):
            return str(project["path"])
        names: List[str] = []
        seen = set()
        current = project_id
        while current in by_id and current not in seen:
            seen.add(current)
            row = by_id[current]
            names.append(str(row.get("name") or current))
            current = row.get("parentId")
        return "/".join(reversed(names))

    return by_id, {project_id: calculate(project_id) for project_id in by_id}


def _item_path(item: Dict[str, Any], project_paths: Dict[Any, str]) -> str:
    if item.get("projectPath"):
        return str(item["projectPath"])
    project_id = item.get("projectId")
    return project_paths.get(project_id) or (str(project_id) if project_id is not None else "")


def _project_matches(path: str, prefixes: List[Any]) -> bool:
    if not prefixes:
        return True
    path = path.strip("/")
    for raw_prefix in prefixes:
        prefix = str(raw_prefix or "").strip("/")
        if not prefix or path == prefix or path.startswith(prefix + "/"):
            return True
    return False


def _load_needed_datasources(
    entry: Dict[str, Any], by_url: Dict[str, Dict[str, Any]]
) -> Tuple[List[Any], Optional[str]]:
    """Return Tableau data source ids referenced by the imported workbook."""
    chartlane_path = entry.get("chartlanePath")
    if not chartlane_path:
        return [], None
    try:
        with open(chartlane_path, "r", encoding="utf-8") as handle:
            document = json.load(handle)
        if not isinstance(document, dict):
            return [], "workbook JSON is not an object"
        rows = document.get("datasources") or []
        if not isinstance(rows, list):
            return [], "workbook JSON datasources is not a list"
    except Exception as exc:
        return [], str(exc)

    needed: List[Any] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        published = row.get("published")
        if not isinstance(published, dict) or not published.get("name"):
            continue
        datasource = by_url.get(str(published["name"]).casefold())
        if datasource is not None:
            datasource_id = datasource.get("id")
            if datasource_id not in needed:
                needed.append(datasource_id)
    return needed, None


def _normalise_rules(rules: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    raw = rules.get("waves") if isinstance(rules, dict) else None
    if not isinstance(raw, list) or not raw:
        raw = [{}]
    result: List[Dict[str, Any]] = []
    for index, source in enumerate(raw):
        rule = source if isinstance(source, dict) else {}
        projects = rule.get("projects") or []
        if isinstance(projects, str):
            projects = [projects]
        else:
            projects = list(projects)
        max_colour = str(rule.get("maxColour") or "amber").lower()
        if max_colour not in _RANK:
            max_colour = "amber"
        limit = rule.get("limit")
        if limit is not None:
            limit = max(0, _as_int(limit))
        result.append({
            "name": str(rule.get("name") or "Wave %d" % (index + 1)),
            "reason": str(rule.get("reason") or ""),
            "projects": projects,
            "minViews": _as_int(rule.get("minViews"), 0),
            "maxColour": max_colour,
            "limit": limit,
            "datasources": bool(rule.get("datasources", False)),
        })
    return result


def plan_waves(
    inventory: Dict[str, Any],
    analysis: Dict[str, Any],
    usage: Optional[Dict[str, Any]] = None,
    rules: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Assign workbooks and their published data sources to migration waves."""
    workbooks = list(inventory.get("workbooks") or [])
    datasources = list(inventory.get("datasources") or [])
    projects = list(inventory.get("projects") or [])
    analysis_workbooks = analysis.get("workbooks") or {}
    analysis_datasources = analysis.get("datasources") or {}
    usage = usage or {}
    wave_rules = _normalise_rules(rules)

    projects_by_id, project_paths = _project_index(projects)
    datasources_by_id = {d.get("id"): d for d in datasources}
    datasources_by_url: Dict[str, Dict[str, Any]] = {}
    for datasource in sorted(datasources, key=lambda d: str(d.get("id") or "")):
        content_url = datasource.get("contentUrl")
        if content_url:
            datasources_by_url.setdefault(str(content_url).casefold(), datasource)

    site_content_url = str((inventory.get("site") or {}).get("contentUrl") or "")
    info: Dict[Any, Dict[str, Any]] = {}
    exclusions: Dict[Any, Dict[str, Any]] = {}
    candidates: List[List[Any]] = [[] for _ in wave_rules]
    by_colour = {colour: 0 for colour in _COLOURS}

    def exclude(workbook_id: Any, reason: str) -> None:
        exclusions[workbook_id] = {
            "id": workbook_id,
            "kind": "workbook",
            "name": info[workbook_id]["name"],
            "reason": reason,
        }

    for workbook in workbooks:
        workbook_id = workbook.get("id")
        entry = analysis_workbooks.get(workbook_id) or {}
        colour = _colour(entry)
        name = str(workbook.get("name") or workbook.get("contentUrl") or workbook_id)
        usage_key = "%s/%s" % (site_content_url, workbook.get("contentUrl") or "")
        if usage_key in usage:
            views = _as_int((usage.get(usage_key) or {}).get("views"), 0)
        else:
            views = _as_int(workbook.get("viewCount"), 0)
        path = _item_path(workbook, project_paths)
        info[workbook_id] = {
            "workbook": workbook,
            "name": name,
            "colour": colour,
            "views": views,
            "path": path,
            "needs": [],
        }
        by_colour[colour] += 1

        if not entry:
            exclude(workbook_id, "analysis error: no analysis entry")
            continue
        if entry.get("error"):
            exclude(workbook_id, "analysis error: %s" % entry["error"])
            continue

        needed, load_error = _load_needed_datasources(entry, datasources_by_url)
        info[workbook_id]["needs"] = needed
        if load_error:
            exclude(workbook_id, "analysis error: %s" % load_error)
            continue

        red_dependencies = [
            datasources_by_id[datasource_id]
            for datasource_id in needed
            if _colour(analysis_datasources.get(datasource_id) or {}) == "red"
        ]
        if red_dependencies:
            red_dependencies.sort(
                key=lambda d: (str(d.get("name") or ""), str(d.get("id") or ""))
            )
            exclude(
                workbook_id,
                "depends on red data source %s" % red_dependencies[0].get("name"),
            )
            continue

        matched_project = False
        failure: Optional[str] = None
        assigned = False
        for wave_index, rule in enumerate(wave_rules):
            if not _project_matches(path, rule["projects"]):
                continue
            matched_project = True
            if views < rule["minViews"]:
                failure = "below minViews %d" % rule["minViews"]
                continue
            if _RANK[colour] > _RANK[rule["maxColour"]]:
                failure = "colour %s above maxColour %s" % (colour, rule["maxColour"])
                continue
            candidates[wave_index].append(workbook_id)
            assigned = True
            break
        if not assigned:
            if matched_project and failure:
                exclude(workbook_id, failure)
            else:
                exclude(workbook_id, "no wave matches project %s" % (path or workbook.get("projectId") or ""))

    planned_by_wave: List[List[Any]] = []
    for wave_index, rule in enumerate(wave_rules):
        ordered = sorted(
            candidates[wave_index],
            key=lambda workbook_id: (
                -info[workbook_id]["views"],
                info[workbook_id]["name"],
                str(workbook_id),
            ),
        )
        limit = rule["limit"]
        planned = ordered if limit is None else ordered[:limit]
        planned_by_wave.append(list(planned))
        if limit is not None:
            for workbook_id in ordered[limit:]:
                exclude(workbook_id, "over limit %d of %s" % (limit, rule["name"]))

    # Dependencies belong to the first planned workbook that references them.
    wave_datasources: List[List[Any]] = [[] for _ in wave_rules]
    datasource_wave: Dict[Any, int] = {}
    for wave_index, workbook_ids in enumerate(planned_by_wave):
        for workbook_id in workbook_ids:
            for datasource_id in info[workbook_id]["needs"]:
                if datasource_id not in datasource_wave:
                    datasource_wave[datasource_id] = wave_index
                    wave_datasources[wave_index].append(datasource_id)

    # Standalone certified data sources are opted in per wave rule.
    ordered_datasources = sorted(datasources, key=lambda d: str(d.get("id") or ""))
    for wave_index, rule in enumerate(wave_rules):
        if not rule["datasources"]:
            continue
        for datasource in ordered_datasources:
            datasource_id = datasource.get("id")
            if datasource_id in datasource_wave:
                continue
            certified = datasource.get("certified", datasource.get("isCertified", False))
            if not certified:
                continue
            path = _item_path(datasource, project_paths)
            if _project_matches(path, rule["projects"]):
                datasource_wave[datasource_id] = wave_index
                wave_datasources[wave_index].append(datasource_id)

    def add_project_and_parents(project_id: Any, needed: set) -> None:
        seen = set()
        current = project_id
        while current is not None and current not in seen:
            seen.add(current)
            needed.add(current)
            project = projects_by_id.get(current)
            if project is None:
                break
            current = project.get("parentId")

    output_waves: List[Dict[str, Any]] = []
    for wave_index, rule in enumerate(wave_rules):
        workbook_ids = planned_by_wave[wave_index]
        datasource_ids = sorted(wave_datasources[wave_index], key=lambda value: str(value))
        needed_projects: set = set()
        for workbook_id in workbook_ids:
            add_project_and_parents(
                info[workbook_id]["workbook"].get("projectId"), needed_projects
            )
        for datasource_id in datasource_ids:
            add_project_and_parents(
                datasources_by_id[datasource_id].get("projectId"), needed_projects
            )
        ordered_projects = sorted(
            needed_projects,
            key=lambda project_id: (
                project_paths.get(project_id) or str(project_id),
                str(project_id),
            ),
        )
        colours = {colour: 0 for colour in _COLOURS}
        for workbook_id in workbook_ids:
            colours[info[workbook_id]["colour"]] += 1
        output_waves.append({
            "name": rule["name"],
            "reason": rule["reason"],
            "workbooks": list(workbook_ids),
            "datasources": datasource_ids,
            "projects": ordered_projects,
            "colours": colours,
            "views": sum(info[workbook_id]["views"] for workbook_id in workbook_ids),
        })

    excluded = sorted(
        exclusions.values(),
        key=lambda item: (item["kind"], str(item["id"]), item["name"]),
    )
    planned_count = sum(len(wave["workbooks"]) for wave in output_waves)
    return {
        "waves": output_waves,
        "excluded": excluded,
        "summary": {
            "workbooks": len(workbooks),
            "planned": planned_count,
            "excluded": len(exclusions),
            "byColour": by_colour,
        },
    }
