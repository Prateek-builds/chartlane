# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Capability names and site-role ceilings for ChartLane Server."""

from typing import Dict, FrozenSet, Set, Tuple

PROJECT_CAPS: Tuple[str, ...] = ("Read", "Write", "ProjectLeader")

WORKBOOK_CAPS: Tuple[str, ...] = (
    "Read",
    "Filter",
    "ViewComments",
    "AddComment",
    "ExportImage",
    "ExportData",
    "ViewUnderlyingData",
    "ShareView",
    "WebAuthoring",
    "Write",
    "ExportXml",
    "ChangeHierarchy",
    "Delete",
    "ChangePermissions",
)

DATASOURCE_CAPS: Tuple[str, ...] = (
    "Read",
    "Connect",
    "Write",
    "ExportXml",
    "ChangeHierarchy",
    "Delete",
    "ChangePermissions",
)

CAPS_BY_TYPE: Dict[str, Tuple[str, ...]] = {
    "project": PROJECT_CAPS,
    "workbook": WORKBOOK_CAPS,
    "datasource": DATASOURCE_CAPS,
}

SITE_ROLES: Tuple[str, ...] = (
    "ServerAdministrator",
    "SiteAdministratorCreator",
    "SiteAdministratorExplorer",
    "Creator",
    "ExplorerCanPublish",
    "Explorer",
    "Viewer",
    "Unlicensed",
)

ADMIN_ROLES: Set[str] = {
    "ServerAdministrator",
    "SiteAdministratorCreator",
    "SiteAdministratorExplorer",
}

PUBLISH_ROLES: Set[str] = {
    "ServerAdministrator",
    "SiteAdministratorCreator",
    "SiteAdministratorExplorer",
    "Creator",
    "ExplorerCanPublish",
}

LEADER_ROLES: Set[str] = {
    "ServerAdministrator",
    "SiteAdministratorCreator",
    "SiteAdministratorExplorer",
    "Creator",
    "ExplorerCanPublish",
    "Explorer",
}

_VIEWER_CEILINGS: Dict[str, FrozenSet[str]] = {
    "project": frozenset(("Read",)),
    "workbook": frozenset(
        (
            "Read",
            "Filter",
            "ViewComments",
            "AddComment",
            "ExportImage",
            "ExportData",
            "ViewUnderlyingData",
            "ShareView",
        )
    ),
    "datasource": frozenset(("Read",)),
}

_EXPLORER_CEILINGS: Dict[str, FrozenSet[str]] = {
    "project": frozenset(("Read",)),
    "workbook": frozenset(
        (
            "Read",
            "Filter",
            "ViewComments",
            "AddComment",
            "ExportImage",
            "ExportData",
            "ViewUnderlyingData",
            "ShareView",
            "WebAuthoring",
            "ExportXml",
        )
    ),
    "datasource": frozenset(("Read", "Connect")),
}


def role_ceiling(role: str, item_type: str) -> FrozenSet[str]:
    """Return the maximum capabilities a role can hold on an item type."""
    if role in PUBLISH_ROLES:
        return frozenset(CAPS_BY_TYPE.get(item_type, ()))
    if role == "Explorer":
        return _EXPLORER_CEILINGS.get(item_type, frozenset())
    if role == "Viewer":
        return _VIEWER_CEILINGS.get(item_type, frozenset())
    return frozenset()


def can_publish(role: str) -> bool:
    """Return whether a site role may publish content."""
    return role in PUBLISH_ROLES


def is_admin(role: str) -> bool:
    """Return whether a site role is an administrative role."""
    return role in ADMIN_ROLES


def can_lead(role: str) -> bool:
    """Return whether a site role may lead a project."""
    return role in LEADER_ROLES


def validate_role(role: str) -> None:
    """Raise ValueError when a site role is not recognised."""
    if role not in SITE_ROLES:
        raise ValueError(f"Unknown site role: {role!r}")
