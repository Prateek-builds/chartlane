# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Move Tableau users, groups, and project permissions to ChartLane."""
from typing import Any, Dict, List

from .mover_common import SITE_ROLES, entry
from .chartlane_api import ChartLaneError


MOVE_ERRORS = (ChartLaneError, ValueError, OSError)


def map_principals(
    ctx: Any, wave: Dict[str, Any], log: List[Dict[str, Any]]
) -> None:
    """Map users by username, optionally creating them, and synchronize groups."""
    dry_run = bool(ctx.options["dry_run"])
    chartlane_users = ctx.chartlane_user_map()

    for user in ctx.inventory["users"]:
        tableau_id = user["id"]
        name = user["name"]
        chartlane_id = chartlane_users.get(name.lower())

        if chartlane_id is None and ctx.options["create_users"] and not dry_run:
            try:
                chartlane_id = ctx.chartlane.ensure_user(
                    name,
                    user.get("fullName") or name,
                    name + "@migrated.invalid",
                    SITE_ROLES.get(user.get("siteRole"), "Viewer"),
                )
            except MOVE_ERRORS as exc:
                log.append(
                    entry(
                        "principals",
                        "user",
                        name,
                        "error",
                        str(exc),
                        tableau_id=tableau_id,
                    )
                )
                continue

        if chartlane_id is None:
            log.append(
                entry(
                    "principals",
                    "user",
                    name,
                    "skipped",
                    "no ChartLane user",
                    tableau_id=tableau_id,
                )
            )
            continue

        if not dry_run:
            ctx.state.id_map("users")[tableau_id] = chartlane_id
        log.append(
            entry(
                "principals",
                "user",
                name,
                "planned" if dry_run else "done",
                tableau_id=tableau_id,
                chartlane_id=chartlane_id,
            )
        )

    for group in ctx.inventory["groups"]:
        tableau_id = group["id"]
        name = group["name"]
        if dry_run:
            log.append(
                entry(
                    "principals",
                    "group",
                    name,
                    "planned",
                    tableau_id=tableau_id,
                )
            )
            continue

        try:
            chartlane_id = ctx.chartlane.ensure_group(name)
        except MOVE_ERRORS as exc:
            log.append(
                entry(
                    "principals",
                    "group",
                    name,
                    "error",
                    str(exc),
                    tableau_id=tableau_id,
                )
            )
            continue

        ctx.state.id_map("groups")[tableau_id] = chartlane_id
        if ctx.options["sync_group_members"]:
            user_map = ctx.state.id_map("users")
            member_ids = [
                user_map[user_id]
                for user_id in group.get("userIds", [])
                if user_id in user_map
            ]
            try:
                ctx.chartlane.set_group_members(chartlane_id, member_ids)
            except MOVE_ERRORS as exc:
                log.append(
                    entry(
                        "principals",
                        "group",
                        name,
                        "error",
                        str(exc),
                        tableau_id=tableau_id,
                        chartlane_id=chartlane_id,
                    )
                )
                continue

        log.append(
            entry(
                "principals",
                "group",
                name,
                "done",
                tableau_id=tableau_id,
                chartlane_id=chartlane_id,
            )
        )


def _map_rules(
    ctx: Any,
    rules: List[Dict[str, Any]],
    log: List[Dict[str, Any]],
    name: str,
    tableau_id: str,
    chartlane_id: Any,
) -> List[Dict[str, Any]]:
    """Translate grantee ids and capability modes, logging dropped grantees."""
    mapped_rules: List[Dict[str, Any]] = []
    for rule in rules:
        grantee_type = rule.get("granteeType")
        grantee_id = rule.get("granteeId")
        if grantee_type == "user":
            mapped_id = ctx.state.id_map("users").get(grantee_id)
        elif grantee_type == "group":
            mapped_id = ctx.state.id_map("groups").get(grantee_id)
        else:
            mapped_id = None

        if mapped_id is None:
            log.append(
                entry(
                    "permissions",
                    "project",
                    name,
                    "skipped",
                    "no ChartLane user for %s" % grantee_id,
                    tableau_id=tableau_id,
                    chartlane_id=chartlane_id,
                )
            )
            continue

        capabilities = {
            capability: "allow" if mode == "Allow" else "deny"
            for capability, mode in (rule.get("capabilities") or {}).items()
        }
        mapped_rules.append(
            {
                "granteeType": grantee_type,
                "granteeId": mapped_id,
                "capabilities": capabilities,
            }
        )
    return mapped_rules


def move_project_permissions(
    ctx: Any, wave: Dict[str, Any], log: List[Dict[str, Any]]
) -> None:
    """Move project rules and non-empty default permission templates."""
    dry_run = bool(ctx.options["dry_run"])
    for pid in wave["projects"]:
        project = ctx.project(pid)
        chartlane_id = ctx.state.id_map("projects").get(pid)
        name = project["path"]

        if dry_run:
            log.append(
                entry(
                    "permissions",
                    "project",
                    name,
                    "planned",
                    tableau_id=pid,
                    chartlane_id=chartlane_id,
                )
            )
            continue
        if chartlane_id is None:
            continue

        try:
            rules = _map_rules(
                ctx,
                project.get("permissions") or [],
                log,
                name,
                pid,
                chartlane_id,
            )
            ctx.chartlane.set_permissions("projects", chartlane_id, rules)
        except MOVE_ERRORS as exc:
            log.append(
                entry(
                    "permissions",
                    "project",
                    name,
                    "error",
                    str(exc),
                    tableau_id=pid,
                    chartlane_id=chartlane_id,
                )
            )

        defaults = project.get("defaultPermissions") or {}
        for kind in ("workbooks", "datasources"):
            try:
                rules = _map_rules(
                    ctx,
                    defaults.get(kind) or [],
                    log,
                    name,
                    pid,
                    chartlane_id,
                )
                if rules:
                    ctx.chartlane.set_default_permissions(chartlane_id, kind, rules)
            except MOVE_ERRORS as exc:
                log.append(
                    entry(
                        "permissions",
                        "project",
                        name,
                        "error",
                        str(exc),
                        tableau_id=pid,
                        chartlane_id=chartlane_id,
                    )
                )
