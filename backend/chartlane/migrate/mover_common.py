# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared context, constants, and log-entry helpers for source_site moves."""
from typing import Any, Dict, Optional


CONTENT_PERMISSIONS = {
    "ManagedByOwner": "managed_by_owner",
    "LockedToProject": "locked_to_project",
    "LockedToProjectWithoutNested": "locked_to_project_without_nested",
}

SITE_ROLES = {
    "Creator": "Creator",
    "Explorer": "Explorer",
    "ExplorerCanPublish": "ExplorerCanPublish",
    "Viewer": "Viewer",
    "Unlicensed": "Unlicensed",
    "SiteAdministratorCreator": "SiteAdministratorCreator",
    "SiteAdministratorExplorer": "SiteAdministratorCreator",
    "ServerAdministrator": "SiteAdministratorCreator",
    "Guest": "Viewer",
}

DEFAULT_OPTIONS = {
    "dry_run": False,
    "overwrite": True,
    "create_users": False,
    "sync_group_members": True,
    "owner_policy": "map_or_admin",
}


class MoveContext:
    """Inputs and shared lookups used while moving one migration wave."""

    def __init__(
        self,
        tableau: Any,
        chartlane: Any,
        state: Any,
        inventory: Dict[str, Any],
        analysis: Dict[str, Any],
        options: Optional[Dict[str, Any]] = None,
    ) -> None:
        self.tableau = tableau
        self.chartlane = chartlane
        self.state = state
        self.inventory = inventory
        self.analysis = analysis
        self.options = dict(DEFAULT_OPTIONS)
        self.options.update(options or {})

    def _find(self, kind: str, id: Optional[str]) -> Optional[Dict[str, Any]]:
        if id is None:
            return None
        for item in self.inventory.get(kind, []):
            if item.get("id") == id:
                return item
        return None

    def wb(self, id: Optional[str]) -> Optional[Dict[str, Any]]:
        return self._find("workbooks", id)

    def ds(self, id: Optional[str]) -> Optional[Dict[str, Any]]:
        return self._find("datasources", id)

    def project(self, id: Optional[str]) -> Optional[Dict[str, Any]]:
        return self._find("projects", id)

    def user(self, id: Optional[str]) -> Optional[Dict[str, Any]]:
        return self._find("users", id)

    def group(self, id: Optional[str]) -> Optional[Dict[str, Any]]:
        return self._find("groups", id)

    def chartlane_user_map(self) -> Dict[str, Any]:
        """Return ChartLane user ids keyed by case-insensitive username."""
        return {
            str(user["username"]).lower(): user["id"]
            for user in self.chartlane.users()
        }


def entry(
    step: str,
    kind: str,
    name: str,
    status: str,
    detail: str = "",
    tableau_id: Optional[str] = None,
    chartlane_id: Any = None,
) -> Dict[str, Any]:
    """Build one complete, JSON-serialisable move log entry."""
    return {
        "step": step,
        "kind": kind,
        "name": name,
        "status": status,
        "detail": detail,
        "tableauId": tableau_id,
        "chartlaneId": chartlane_id,
    }
