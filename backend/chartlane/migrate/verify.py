# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Verify that the content of a migration wave exists and matches in ChartLane."""
import re
from typing import Any, Dict, Optional, Tuple


def _result(status: str, problems: Optional[list] = None) -> Dict[str, Any]:
    return {"status": status, "problems": list(problems or [])}


def _view_key(name: Any) -> str:
    """Tableau and ChartLane view names ignore case and whitespace for parity."""
    return "".join(str(name or "").split()).lower()


def _project_key(path: Any) -> str:
    """Ignore formatting whitespace around project-path separators."""
    return re.sub(r"\s*/\s*", "/", str(path or ""))


def _chartlane_project_path(detail: Dict[str, Any]) -> Any:
    path = detail.get("projectPath")
    if path is not None:
        return path
    project = detail.get("project")
    if isinstance(project, dict):
        return project.get("path") or project.get("projectPath") or project.get("name")
    if isinstance(project, str):
        return project
    return None


def _load_detail(
    ctx: Any, kind: str, chartlane_id: Any
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """Fetch one ChartLane detail, converting item-level failures into results."""
    try:
        response = ctx.chartlane.http.get("/api/server/%s/%s" % (kind, chartlane_id))
    except Exception as exc:
        return None, _result("mismatch", ["ChartLane lookup failed: %s" % exc])

    if response.status_code == 404:
        return None, _result("missing", ["not found in ChartLane"])
    if not 200 <= response.status_code < 300:
        return None, _result(
            "mismatch", ["ChartLane lookup failed: HTTP %s" % response.status_code]
        )

    try:
        detail = response.json()
    except (TypeError, ValueError) as exc:
        return None, _result("mismatch", ["invalid ChartLane response: %s" % exc])
    if not isinstance(detail, dict):
        return None, _result("mismatch", ["invalid ChartLane response"])
    return detail, None


def _verify_workbook(
    source: Dict[str, Any],
    detail: Dict[str, Any],
    user_map: Dict[str, Any],
) -> Dict[str, Any]:
    problems = []

    chartlane_views = set()
    for view in detail.get("views") or []:
        name = view.get("name") if isinstance(view, dict) else view
        chartlane_views.add(_view_key(name))

    for view in source.get("views") or []:
        name = view.get("name") if isinstance(view, dict) else view
        if _view_key(name) not in chartlane_views:
            problems.append("view missing in ChartLane: %s" % name)

    source_project = source.get("projectPath")
    chartlane_project = _chartlane_project_path(detail)
    if _project_key(source_project) != _project_key(chartlane_project):
        problems.append("project differs: %s vs %s" % (source_project, chartlane_project))

    tableau_owner = source.get("ownerId")
    if tableau_owner in user_map:
        if detail.get("ownerId") != user_map[tableau_owner]:
            problems.append("owner differs")

    if source.get("name") != detail.get("name"):
        problems.append(
            "name differs: %s vs %s" % (source.get("name"), detail.get("name"))
        )

    return _result("mismatch" if problems else "ok", problems)


def _verify_datasource(
    source: Dict[str, Any], detail: Dict[str, Any]
) -> Dict[str, Any]:
    problems = []
    if "certified" in detail and source.get("certified") != detail.get("certified"):
        problems.append("certified differs")
    return _result("mismatch" if problems else "ok", problems)


def _verify_one(
    ctx: Any,
    kind: str,
    tableau_id: str,
    user_map: Dict[str, Any],
) -> Dict[str, Any]:
    chartlane_id = ctx.state.id_map(kind).get(tableau_id)
    if chartlane_id is None:
        return _result("missing", ["not moved"])

    detail, failure = _load_detail(ctx, kind, chartlane_id)
    if failure is not None:
        return failure
    assert detail is not None

    if kind == "workbooks":
        source = ctx.wb(tableau_id) or {}
        return _verify_workbook(source, detail, user_map)
    source = ctx.ds(tableau_id) or {}
    return _verify_datasource(source, detail)


def verify_wave(ctx: Any, wave: Dict[str, Any]) -> Dict[str, Any]:
    """Verify every workbook and data source in a wave without aborting on failures."""
    out = {
        "workbooks": {},
        "datasources": {},
        "summary": {"ok": 0, "mismatch": 0, "missing": 0},
    }
    user_map = ctx.state.id_map("users")

    for kind in ("workbooks", "datasources"):
        for tableau_id in wave.get(kind) or []:
            result = _verify_one(ctx, kind, tableau_id, user_map)
            out[kind][tableau_id] = result
            out["summary"][result["status"]] += 1

    return out
