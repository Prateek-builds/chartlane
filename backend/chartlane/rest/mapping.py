# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Mappings between REST API attribute values and ChartLane service values."""
from typing import Any, Dict

from . import errors


_CONTENT_PERMISSIONS_TO_CHARTLANE: Dict[str, str] = {
    "LockedToProject": "locked_to_project",
    "ManagedByOwner": "managed_by_owner",
    "LockedToProjectWithoutNested": "locked_to_project_without_nested",
}
_CONTENT_PERMISSIONS_TO_TABLEAU: Dict[str, str] = {
    chartlane_value: rest_value
    for rest_value, chartlane_value in _CONTENT_PERMISSIONS_TO_CHARTLANE.items()
}


def content_permissions_to_chartlane(value: Any) -> str:
    """Convert a REST contentPermissions value to its ChartLane representation."""
    try:
        return _CONTENT_PERMISSIONS_TO_CHARTLANE[value]
    except (KeyError, TypeError):
        raise errors.invalid_attribute("contentPermissions", value) from None


def content_permissions_to_tableau(value: Any) -> str:
    """Convert a ChartLane content-permissions mode to its REST representation."""
    try:
        return _CONTENT_PERMISSIONS_TO_TABLEAU[value]
    except (KeyError, TypeError):
        raise errors.invalid_attribute("contentPermissions", value) from None
