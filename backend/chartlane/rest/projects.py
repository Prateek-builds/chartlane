# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST endpoints for projects visible to the signed-in user."""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import access, models

from .common import (
    RestError,
    apply_query,
    iso,
    paged,
    parse_filter,
    parse_paging,
    parse_sort,
    rest_current,
    site_guard,
)


router = APIRouter()

_PROJECT_FIELDS = {
    "name": "str",
    "parentProjectId": "num",
    "ownerId": "num",
    "createdAt": "date",
    "updatedAt": "date",
}


def _not_found() -> RestError:
    return RestError(
        404,
        "404000",
        "Not Found",
        "Project not found",
    )


def _path_id(value: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        raise _not_found() from None


def _content_permissions(value: Optional[str]) -> str:
    text = (value or "managed_by_owner").strip()
    normalized = text.replace("-", "_").replace(" ", "_").casefold()
    if normalized in ("managed_by_owner", "managedbyowner", "unlocked"):
        return "ManagedByOwner"
    return "LockedToProject"


def _project_row(project: models.Project) -> Dict[str, Any]:
    """Build a row with native values for filtering and sorting."""
    return {
        "id": str(project.id),
        "name": project.name,
        "description": project.description or "",
        "contentPermissions": _content_permissions(project.content_permissions),
        "parentProjectId": project.parent_id,
        "ownerId": project.owner_id,
        "owner": {"id": str(project.owner_id)},
        "createdAt": project.created_at,
        "updatedAt": project.updated_at,
    }


def _public_project(row: Dict[str, Any]) -> Dict[str, Any]:
    parent_id = row["parentProjectId"]
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "contentPermissions": row["contentPermissions"],
        "parentProjectId": str(parent_id) if parent_id is not None else None,
        "owner": {"id": row["owner"]["id"]},
        "createdAt": iso(row["createdAt"]),
        "updatedAt": iso(row["updatedAt"]),
    }


@router.get("/sites/{site_id}/projects")
def list_projects(
    site_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter: Optional[str] = Query(None),
    sort: Optional[str] = Query(None),
    fields: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """List only projects returned by the server's visibility rules."""
    site_guard(cur, site_id)
    _ = fields

    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter, _PROJECT_FIELDS)
    sorts = parse_sort(sort, _PROJECT_FIELDS)

    visible_ids = access.visible_project_ids(db, cur.principal)
    projects: List[models.Project]
    if visible_ids:
        projects = (
            db.query(models.Project)
            .filter(
                models.Project.site_id == cur.site.id,
                models.Project.id.in_(visible_ids),
            )
            .all()
        )
    else:
        projects = []

    rows = [_project_row(project) for project in projects]
    page_rows, total = apply_query(rows, filters, sorts, size, number)
    public_rows = [_public_project(row) for row in page_rows]
    return paged("projects", "project", public_rows, total, size, number)


@router.get("/sites/{site_id}/projects/{project_id}")
def get_project(
    site_id: str,
    project_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Return one visible project, hiding inaccessible projects as 404."""
    site_guard(cur, site_id)
    target_id = _path_id(project_id)

    visible_ids = access.visible_project_ids(db, cur.principal)
    if target_id not in visible_ids:
        raise _not_found()

    project = (
        db.query(models.Project)
        .filter(
            models.Project.id == target_id,
            models.Project.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if project is None:
        raise _not_found()

    return {"project": _public_project(_project_row(project))}
