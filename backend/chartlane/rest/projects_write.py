# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST endpoints for creating, updating, and deleting projects."""
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import models, projects as project_service
from chartlane.server.projects_delete import delete_project as delete_project_service

from . import errors
from .common import rest_current, site_guard
from .mapping import (
    content_permissions_to_tableau,
    content_permissions_to_chartlane,
)
from .projects import _path_id, _project_row, _public_project


router = APIRouter()


def _project_payload(body: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise errors.missing_attribute("project")
    project = body.get("project")
    if not isinstance(project, dict):
        raise errors.missing_attribute("project")
    return project


def _attribute_id(value: Any, attribute: str) -> int:
    if (
        value is None
        or isinstance(value, bool)
        or not isinstance(value, (int, str))
    ):
        raise errors.invalid_attribute(attribute, value)
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        raise errors.invalid_attribute(attribute, value) from None


def _description(value: Any) -> Optional[str]:
    if value is not None and not isinstance(value, str):
        raise errors.invalid_attribute("description", value)
    return value


def _project_response(project: models.Project) -> dict:
    """Reuse the read endpoint's serialization for write responses."""
    row = _project_row(project)
    row["contentPermissions"] = content_permissions_to_tableau(
        project.content_permissions or "managed_by_owner"
    )
    return {"project": _public_project(row)}


@router.post("/sites/{site_id}/projects", status_code=201)
def create_project(
    site_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Create a top-level or nested project on the token's site."""
    site_guard(cur, site_id)
    payload = _project_payload(body)

    name = payload.get("name")
    if name is None:
        raise errors.missing_attribute("name")

    parent_id: Optional[int] = None
    if payload.get("parentProjectId") is not None:
        parent_id = _attribute_id(
            payload["parentProjectId"],
            "parentProjectId",
        )

    content_permissions = content_permissions_to_chartlane(
        payload.get("contentPermissions", "ManagedByOwner")
    )
    description = _description(payload.get("description", ""))

    with errors.translate("project"):
        project = project_service.create_project(
            db,
            cur,
            name=name,
            parent_id=parent_id,
            description=description if description is not None else "",
            content_permissions=content_permissions,
        )
    return _project_response(project)


@router.put("/sites/{site_id}/projects/{project_id}")
def update_project(
    site_id: str,
    project_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Update project attributes and optionally move or reassign it."""
    site_guard(cur, site_id)
    target_id = _path_id(project_id)
    payload = _project_payload(body)
    changes: Dict[str, Any] = {}

    if "name" in payload:
        if payload["name"] is None:
            raise errors.invalid_attribute("name", payload["name"])
        changes["name"] = payload["name"]

    if "description" in payload:
        changes["description"] = _description(payload["description"])

    if "contentPermissions" in payload:
        changes["contentPermissions"] = content_permissions_to_chartlane(
            payload["contentPermissions"]
        )

    if "parentProjectId" in payload:
        parent_value = payload["parentProjectId"]
        changes["parentId"] = (
            None
            if parent_value is None
            else _attribute_id(parent_value, "parentProjectId")
        )

    if "ownerId" in payload:
        changes["ownerId"] = _attribute_id(payload["ownerId"], "ownerId")

    with errors.translate("project"):
        project = project_service.update_project(
            db,
            cur,
            target_id,
            changes,
        )
    return _project_response(project)


@router.delete("/sites/{site_id}/projects/{project_id}", status_code=204)
def delete_project(
    site_id: str,
    project_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Delete a project, including its nested projects and their content."""
    site_guard(cur, site_id)
    target_id = _path_id(project_id)

    with errors.translate("project"):
        delete_project_service(db, cur, target_id)
    return Response(status_code=204)
