# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Project service operations, including visibility, creation and moves."""
from typing import Any, Dict, List, Optional, Set

import sqlalchemy as sa
from sqlalchemy.orm import Session

from . import access, models
from .capabilities import is_admin
from .errors import BadInput, Conflict, Forbidden, NotFound
from .models import DataSource, Project, SiteUser, User, Workbook


CONTENT_MODES = (
    "managed_by_owner",
    "locked_to_project",
    "locked_to_project_without_nested",
)


def validate_project_name(name: str) -> str:
    """Return a stripped project name, rejecting empty or overlong names."""
    if not isinstance(name, str):
        raise BadInput("Project name must be between 1 and 255 characters")
    cleaned = name.strip()
    if not 1 <= len(cleaned) <= 255:
        raise BadInput("Project name must be between 1 and 255 characters")
    return cleaned


def _validate_content_mode(content_permissions: str) -> str:
    if content_permissions not in CONTENT_MODES:
        raise BadInput("Invalid contentPermissions")
    return content_permissions


def get_visible(db: Session, cur: Any, project_id: int) -> Project:
    """Load a site-scoped project only when it is visible to the principal."""
    project = (
        db.query(Project)
        .filter(
            Project.id == project_id,
            Project.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if project is None:
        raise NotFound("Project not found")
    if project.id not in access.visible_project_ids(db, cur.principal):
        raise NotFound("Project not found")
    return project


def require_leader(db: Session, cur: Any, project: Project) -> None:
    """Require the effective ProjectLeader capability on a project."""
    capabilities = access.capabilities(
        db, cur.principal, "project", project
    )
    if "ProjectLeader" not in capabilities:
        raise Forbidden("Project leader permission required")


def _sibling_name_exists(
    db: Session,
    site_id: int,
    parent_id: Optional[int],
    name: str,
    exclude_id: Optional[int] = None,
) -> bool:
    query = db.query(Project.id).filter(
        Project.site_id == site_id,
        sa.func.lower(Project.name) == name.lower(),
    )
    if parent_id is None:
        query = query.filter(Project.parent_id.is_(None))
    else:
        query = query.filter(Project.parent_id == parent_id)
    if exclude_id is not None:
        query = query.filter(Project.id != exclude_id)
    return query.first() is not None


def _require_unique_sibling_name(
    db: Session,
    site_id: int,
    parent_id: Optional[int],
    name: str,
    exclude_id: Optional[int] = None,
) -> None:
    if _sibling_name_exists(
        db,
        site_id,
        parent_id,
        name,
        exclude_id=exclude_id,
    ):
        raise Conflict("A sibling project with this name already exists")


def _content_counts(
    db: Session,
    cur: Any,
    item_type: str,
    model: Any,
    project_ids: Optional[Set[int]] = None,
) -> Dict[int, int]:
    """Count readable items directly in each project with one grouped query."""
    readable = access.readable_ids(db, cur.principal, item_type)
    query = db.query(model.project_id, sa.func.count(model.id)).filter(
        model.site_id == cur.site.id,
        model.id.in_(tuple(readable)),
    )
    if project_ids is not None:
        query = query.filter(model.project_id.in_(tuple(project_ids)))
    rows = query.group_by(model.project_id).all()
    return {
        project_id: int(count)
        for project_id, count in rows
    }


def project_dict(
    db: Session,
    cur: Any,
    project: Project,
    counts: Optional[Dict[str, Dict[int, int]]] = None,
) -> Dict[str, Any]:
    """Serialize a project and its readable, direct-child content counts.

    ``counts`` may contain precomputed ``workbook`` and ``datasource`` maps
    keyed by project id. Without it, counts are computed for this project.
    """
    resolved_counts = counts
    if resolved_counts is None:
        resolved_counts = {
            "workbook": _content_counts(
                db,
                cur,
                "workbook",
                Workbook,
                {project.id},
            ),
            "datasource": _content_counts(
                db,
                cur,
                "datasource",
                DataSource,
                {project.id},
            ),
        }

    owner = db.get(User, project.owner_id)
    return {
        "id": project.id,
        "parentId": project.parent_id,
        "name": project.name,
        "description": project.description,
        "ownerId": project.owner_id,
        "ownerName": owner.display_name if owner is not None else "",
        "contentPermissions": project.content_permissions,
        "path": access.project_path(db, project),
        "capabilities": sorted(
            access.capabilities(db, cur.principal, "project", project)
        ),
        "workbookCount": resolved_counts.get("workbook", {}).get(
            project.id, 0
        ),
        "datasourceCount": resolved_counts.get("datasource", {}).get(
            project.id, 0
        ),
    }


def list_projects(db: Session, cur: Any) -> List[Dict[str, Any]]:
    """List visible projects by path with permission-aware direct counts."""
    visible_ids = access.visible_project_ids(db, cur.principal)
    if not visible_ids:
        return []

    projects = (
        db.query(Project)
        .filter(
            Project.site_id == cur.site.id,
            Project.id.in_(tuple(visible_ids)),
        )
        .all()
    )
    if not projects:
        return []

    project_ids = {project.id for project in projects}
    counts = {
        "workbook": _content_counts(
            db,
            cur,
            "workbook",
            Workbook,
            project_ids,
        ),
        "datasource": _content_counts(
            db,
            cur,
            "datasource",
            DataSource,
            project_ids,
        ),
    }

    result = [
        project_dict(db, cur, project, counts=counts)
        for project in projects
    ]
    result.sort(key=lambda item: (item["path"], item["id"]))
    return result


def create_project(
    db: Session,
    cur: Any,
    name: str,
    parent_id: Optional[int] = None,
    description: str = "",
    content_permissions: str = "managed_by_owner",
) -> Project:
    """Create a project, copying parent default templates for nested projects."""
    cleaned_name = validate_project_name(name)
    _validate_content_mode(content_permissions)

    parent: Optional[Project] = None
    if parent_id is None:
        if not is_admin(cur.principal.site_role):
            raise Forbidden(
                "Only administrators can create top-level projects"
            )
    else:
        parent = get_visible(db, cur, parent_id)
        require_leader(db, cur, parent)

    actual_parent_id = parent.id if parent is not None else None
    _require_unique_sibling_name(
        db,
        cur.site.id,
        actual_parent_id,
        cleaned_name,
    )

    project = Project(
        site_id=cur.site.id,
        parent_id=actual_parent_id,
        name=cleaned_name,
        description=description if description is not None else "",
        owner_id=cur.user.id,
        content_permissions=content_permissions,
    )
    db.add(project)
    db.flush()

    if parent is not None:
        for scope in ("default_workbook", "default_datasource"):
            template = access.get_rules(db, scope, parent.id)
            access.set_rules(
                db,
                cur.site.id,
                scope,
                project.id,
                template,
            )

    db.flush()
    return project


def _validate_owner(db: Session, cur: Any, owner_id: int) -> User:
    owner = db.query(User).filter(User.id == owner_id).one_or_none()
    if owner is None:
        raise BadInput("Unknown project owner")

    membership = (
        db.query(SiteUser)
        .filter(
            SiteUser.site_id == cur.site.id,
            SiteUser.user_id == owner.id,
        )
        .one_or_none()
    )
    if membership is None or membership.site_role in (
        "Unlicensed",
        "Viewer",
    ):
        raise BadInput(
            "Project owner must belong to this site with a role above Viewer"
        )
    return owner


def update_project(
    db: Session,
    cur: Any,
    project_id: int,
    changes: Dict[str, Any],
) -> Project:
    """Update project fields and optionally move it in the project tree."""
    project = get_visible(db, cur, project_id)
    require_leader(db, cur, project)

    new_name = project.name
    if "name" in changes:
        new_name = validate_project_name(changes["name"])

    new_content_permissions = project.content_permissions
    if "contentPermissions" in changes:
        new_content_permissions = _validate_content_mode(
            changes["contentPermissions"]
        )

    new_owner: Optional[User] = None
    if "ownerId" in changes:
        new_owner = _validate_owner(db, cur, changes["ownerId"])

    moving = "parentId" in changes
    target_parent_id = (
        changes["parentId"] if moving else project.parent_id
    )

    if moving:
        if target_parent_id is None:
            if not is_admin(cur.principal.site_role):
                raise Forbidden(
                    "Only administrators can move a project to the top level"
                )
        else:
            if target_parent_id == project.id or any(
                descendant.id == target_parent_id
                for descendant in access.descendants(db, project)
            ):
                raise BadInput(
                    "A project cannot be moved into itself or a descendant"
                )
            parent = get_visible(db, cur, target_parent_id)
            require_leader(db, cur, parent)

    if "name" in changes or moving:
        _require_unique_sibling_name(
            db,
            cur.site.id,
            target_parent_id,
            new_name,
            exclude_id=project.id,
        )

    if "name" in changes:
        project.name = new_name
    if "description" in changes:
        description = changes["description"]
        project.description = description if description is not None else ""
    if new_owner is not None:
        project.owner_id = new_owner.id
    if "contentPermissions" in changes:
        project.content_permissions = new_content_permissions
    if moving:
        project.parent_id = target_parent_id

    project.updated_at = models.utcnow()
    db.flush()
    return project
