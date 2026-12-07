# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Orchestrate one migration wave, logging failures without stopping the wave."""
from typing import Any, Callable

from .mover_common import MoveContext, entry
from .mover_content import (
    apply_item_permissions,
    move_datasources,
    move_workbooks,
    store_schedules,
)
from .mover_principals import map_principals
from .mover_projects import move_projects

try:
    from .mover_projects import move_project_permissions
except ImportError:
    from .mover_principals import move_project_permissions

__all__ = ["MoveContext", "move_wave"]


def _move_projects(ctx: MoveContext, wave: dict, log: list) -> None:
    """Delegate project moves using canonical slash-separated API paths."""
    chartlane = getattr(ctx, "chartlane", None)
    ensure = getattr(chartlane, "ensure_project", None)
    if not callable(ensure):
        move_projects(ctx, wave, log)
        return

    def ensure_canonical(path: str, *args: Any, **kwargs: Any) -> Any:
        canonical = "/".join(part.strip() for part in path.split("/"))
        return ensure(canonical, *args, **kwargs)

    chartlane.ensure_project = ensure_canonical
    try:
        move_projects(ctx, wave, log)
    finally:
        chartlane.ensure_project = ensure


def move_wave(ctx: MoveContext, wave: dict) -> list:
    """Move a wave in dependency order and return its complete move log."""
    log = []

    def run(step: str, fn: Callable[..., Any], *args: Any) -> None:
        try:
            fn(*args)
        except Exception as exc:
            log.append(entry(step, "wave", wave["name"], "error", str(exc)))

    run("principals", map_principals, ctx, wave, log)
    run("projects", _move_projects, ctx, wave, log)
    run("permissions", move_project_permissions, ctx, wave, log)
    run("datasource", move_datasources, ctx, wave, log)
    run("workbook", move_workbooks, ctx, wave, log)

    if not ctx.options.get("dry_run"):
        for kind, lookup in (("datasources", ctx.ds), ("workbooks", ctx.wb)):
            id_map = ctx.state.id_map(kind)
            for tableau_id in wave.get(kind, []):
                chartlane_id = id_map.get(tableau_id)
                if chartlane_id is not None:
                    run(
                        "permissions",
                        apply_item_permissions,
                        ctx,
                        kind,
                        lookup(tableau_id),
                        chartlane_id,
                        log,
                    )

    run("schedule", store_schedules, ctx, wave, log)
    if ctx.options.get("create_jobs", True):
        from .mover_jobs import create_jobs
        run("schedule", create_jobs, ctx, wave, log)
    ctx.state.set("moves", (ctx.state.get("moves") or []) + log)
    return log
