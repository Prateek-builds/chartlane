# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tableau-shaped permission responses backed by the server grant services."""
from typing import Any, Dict, List

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import access, grants, models
from chartlane.server.errors import Forbidden, NotFound

from .common import rest_current, site_guard


router = APIRouter()

_ITEM_MODELS = {
    "project": models.Project,
    "workbook": models.Workbook,
    "datasource": models.DataSource,
}
_NOT_FOUND_DETAILS = {
    "project": "Project not found",
    "workbook": "Workbook not found",
    "datasource": "Data source not found",
}
_MODE_NAMES = {
    "allow": "Allow",
    "deny": "Deny",
}


def _require_permission_access(
    db: Session,
    cur: Current,
    item_type: str,
    item_id: int,
) -> None:
    """Require the same capability needed to edit the item's permissions."""
    item = db.get(_ITEM_MODELS[item_type], item_id)
    if item is None or item.site_id != cur.site.id:
        raise NotFound(_NOT_FOUND_DETAILS[item_type])

    required = (
        "ProjectLeader" if item_type == "project" else "ChangePermissions"
    )
    if access.can(db, cur.principal, item_type, item, required):
        return

    if item_type == "project":
        raise Forbidden("Project leader permission required")
    raise Forbidden("ChangePermissions permission required")


def _permissions_payload(
    item_type: str,
    item_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    grantee_capabilities: List[Dict[str, Any]] = []

    for rule in payload.get("rules", []):
        capabilities = []
        for name, mode in (rule.get("capabilities") or {}).items():
            capabilities.append(
                {
                    "name": name,
                    "mode": _MODE_NAMES[mode],
                }
            )

        grantee_capabilities.append(
            {
                rule["granteeType"]: {"id": str(rule["granteeId"])},
                "capabilities": {"capability": capabilities},
            }
        )

    return {
        "permissions": {
            item_type: {"id": str(item_id)},
            "granteeCapabilities": grantee_capabilities,
        }
    }


def _get_permissions(
    db: Session,
    cur: Current,
    site_id: str,
    item_type: str,
    item_id: int,
) -> Dict[str, Any]:
    site_guard(cur, site_id)

    # The service performs the site and Read-visibility checks first, ensuring
    # that inaccessible content remains indistinguishable from missing content.
    payload = grants.get_permissions(db, cur, item_type, item_id)
    _require_permission_access(db, cur, item_type, item_id)
    return _permissions_payload(item_type, item_id, payload)


@router.get("/sites/{site_id}/projects/{project_id}/permissions")
def get_project_permissions(
    site_id: str,
    project_id: int,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _get_permissions(db, cur, site_id, "project", project_id)


@router.get("/sites/{site_id}/workbooks/{workbook_id}/permissions")
def get_workbook_permissions(
    site_id: str,
    workbook_id: int,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _get_permissions(db, cur, site_id, "workbook", workbook_id)


@router.get("/sites/{site_id}/datasources/{datasource_id}/permissions")
def get_datasource_permissions(
    site_id: str,
    datasource_id: int,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _get_permissions(db, cur, site_id, "datasource", datasource_id)
