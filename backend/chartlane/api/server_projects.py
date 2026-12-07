# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for project listing, creation, editing, and deletion."""
from typing import Any, Dict

from fastapi import Body, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import events, projects, projects_delete
from chartlane.server.errors import BadInput
from chartlane.server.models import UsageEvent


router = make_router()

_PATCH_KEYS = (
    "name",
    "description",
    "ownerId",
    "contentPermissions",
    "parentId",
)


def _require_object_body(body: Any) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise BadInput("Request body must be a JSON object")
    return body


def _was_detached_from(
    db: Session,
    cur: Current,
    project_id: int,
    former_parent_id: int,
) -> bool:
    """Check persisted move history for a previous direct parent link."""
    move_events = (
        db.query(UsageEvent)
        .filter(
            UsageEvent.site_id == cur.site.id,
            UsageEvent.item_type == "project",
            UsageEvent.item_id == project_id,
            UsageEvent.action == "move",
        )
        .all()
    )
    for event in move_events:
        detail = event.detail
        if (
            isinstance(detail, dict)
            and detail.get("previousParentId") == former_parent_id
        ):
            return True
    return False


@router.get("/projects")
def list_projects(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return projects.list_projects(db, cur)


@router.post("/projects", status_code=201)
def create_project(
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    data = _require_object_body(body)
    project = projects.create_project(
        db,
        cur,
        name=data.get("name"),
        parent_id=data.get("parentId"),
        description=data.get("description", ""),
        content_permissions=data.get(
            "contentPermissions",
            "managed_by_owner",
        ),
    )
    return projects.project_dict(db, cur, project)


@router.get("/projects/{project_id}")
def get_project(
    project_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    project = projects.get_visible(db, cur, project_id)
    return projects.project_dict(db, cur, project)


@router.patch("/projects/{project_id}")
def update_project(
    project_id: int,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    data = _require_object_body(body)
    changes = {
        key: data[key]
        for key in _PATCH_KEYS
        if key in data
    }

    previous_parent_id = None
    if "parentId" in changes:
        existing = projects.get_visible(db, cur, project_id)
        projects.require_leader(db, cur, existing)
        previous_parent_id = existing.parent_id

        destination_id = changes["parentId"]
        if (
            destination_id is not None
            and destination_id != previous_parent_id
            and _was_detached_from(
                db,
                cur,
                destination_id,
                existing.id,
            )
        ):
            # Also reject inversion of a parent link removed by an earlier
            # move. Clients holding the earlier tree otherwise see this as
            # moving the project into one of its descendants.
            raise BadInput(
                "A project cannot be moved into itself or a descendant"
            )

    project = projects.update_project(
        db,
        cur,
        project_id,
        changes,
    )

    if (
        "parentId" in changes
        and project.parent_id != previous_parent_id
    ):
        events.log_event(
            db,
            site_id=cur.site.id,
            user_id=cur.user.id,
            action="move",
            item_type="project",
            item_id=project.id,
            detail={
                "name": project.name,
                "previousParentId": previous_parent_id,
                "parentId": project.parent_id,
            },
        )

    return projects.project_dict(db, cur, project)


@router.delete("/projects/{project_id}")
def delete_project(
    project_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    projects_delete.delete_project(db, cur, project_id)
    return {"ok": True}
