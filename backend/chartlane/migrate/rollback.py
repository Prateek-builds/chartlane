# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Rollback the ChartLane content moved by one migration wave."""
from typing import Any, Dict, List

from .mover_common import entry
from .chartlane_api import ChartLaneError


def rollback_wave(
    ctx: Any, wave: Dict[str, Any], confirm: bool = False
) -> List[Dict[str, Any]]:
    """Delete moved workbooks, then data sources, and clear their id mappings.

    Without ``confirm`` this only records the planned deletions. Projects and
    principals are deliberately left untouched. A missing ChartLane item is
    considered already rolled back; other failures are logged and do not stop
    the remaining items.
    """
    logs: List[Dict[str, Any]] = []

    for kind, lookup in (("workbooks", ctx.wb), ("datasources", ctx.ds)):
        id_map = ctx.state.id_map(kind)
        for tableau_id in wave.get(kind) or []:
            chartlane_id = id_map.get(tableau_id)
            if chartlane_id is None or chartlane_id == "":
                continue

            item = lookup(tableau_id)
            name = (
                str(item.get("name") or tableau_id)
                if item is not None
                else str(tableau_id)
            )

            if not confirm:
                status, detail = "planned", "would delete"
            else:
                try:
                    ctx.chartlane.delete(kind, chartlane_id)
                    status, detail = "done", "deleted"
                except ChartLaneError as exc:
                    if exc.status == 404:
                        status, detail = "skipped", "already gone"
                    else:
                        status, detail = "error", exc.message
                except Exception as exc:
                    status = "error"
                    detail = str(exc) or exc.__class__.__name__

                # Keep failed mappings so a later rollback can retry them.
                if status in ("done", "skipped"):
                    id_map.pop(tableau_id, None)

            log = entry(
                "rollback",
                kind,
                name,
                status,
                detail,
                tableau_id=tableau_id,
                chartlane_id=chartlane_id,
            )
            logs.append(log)
            # Saving the log also persists any live id-map mutation above.
            ctx.state.append("moves", log)

    return logs
