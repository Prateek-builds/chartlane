# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Move the projects required by one migration wave, parents first."""
from typing import Any, Dict, List

from .mover_common import CONTENT_PERMISSIONS, entry
from .chartlane_api import ChartLaneError


def move_projects(
    ctx: Any, wave: Dict[str, Any], log: List[Dict[str, Any]]
) -> None:
    """Create or reuse projects and record their Tableau-to-ChartLane id mapping."""
    for pid in wave.get("projects", []):
        p = ctx.project(pid)
        try:
            if ctx.options["dry_run"]:
                log.append(
                    entry(
                        "projects",
                        "project",
                        p["path"],
                        "planned",
                        tableau_id=pid,
                    )
                )
                continue

            chartlane_id = ctx.chartlane.ensure_project(
                p["path"],
                CONTENT_PERMISSIONS.get(
                    p["contentPermissions"], "managed_by_owner"
                ),
                p.get("description") or "",
            )
            ctx.state.id_map("projects")[pid] = chartlane_id

            chartlane_owner_id = ctx.state.id_map("users").get(p["ownerId"])
            if chartlane_owner_id:
                ctx.chartlane.set_project_owner(chartlane_id, chartlane_owner_id)

            log.append(
                entry(
                    "projects",
                    "project",
                    p["path"],
                    "done",
                    tableau_id=pid,
                    chartlane_id=chartlane_id,
                )
            )
        except (ChartLaneError, ValueError, OSError) as exc:
            log.append(
                entry(
                    "projects",
                    "project",
                    p["path"],
                    "error",
                    detail=str(exc),
                    tableau_id=pid,
                )
            )
