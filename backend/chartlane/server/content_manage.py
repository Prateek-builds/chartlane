# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Update, move, and delete published workbooks and data sources."""
from typing import Any, Dict, Optional

from sqlalchemy import delete
from sqlalchemy.orm import Session

from . import access, models
from .capabilities import is_admin
from .content_common import (
    KINDS,
    Kind,
    detail,
    load_item,
    validate_name,
    validate_tags,
)
from .errors import BadInput, Conflict, Forbidden, NotFound
from .events import log_event


def _resolve_kind(kind: Any) -> Kind:
    """Accept a registered content kind or its canonical name."""
    if isinstance(kind, str):
        try:
            return KINDS[kind]
        except KeyError:
            raise BadInput("unknown content kind")
    return kind


def _ensure_name_available(
    db: Session,
    kind: Kind,
    site_id: int,
    project_id: int,
    name: str,
    exclude_id: Optional[int] = None,
) -> None:
    """Ensure a content name is unique within a project, ignoring case."""
    rows = (
        db.query(kind.item.id, kind.item.name)
        .filter(
            kind.item.site_id == site_id,
            kind.item.project_id == project_id,
        )
        .all()
    )
    folded_name = name.casefold()
    for existing_id, existing_name in rows:
        if exclude_id is not None and existing_id == exclude_id:
            continue
        if isinstance(existing_name, str) and (
            existing_name.casefold() == folded_name
        ):
            raise Conflict("name already exists")


def _delete_rows(db: Session, model: Any, *criteria: Any) -> None:
    """Delete matching rows without relying on ORM relationships or cascades."""
    db.execute(delete(model).where(*criteria))


def patch_item(
    db: Session,
    cur: Any,
    kind: Kind,
    item_id: int,
    changes: dict,
) -> dict:
    """Apply the supported metadata changes to a workbook or data source."""
    kind = _resolve_kind(kind)
    item = load_item(db, cur, kind, item_id, need="Write")

    if not isinstance(changes, dict):
        raise BadInput("invalid changes")

    updates: Dict[str, Any] = {}

    if "name" in changes:
        name = validate_name(changes["name"])
        _ensure_name_available(
            db,
            kind,
            cur.site.id,
            item.project_id,
            name,
            exclude_id=item.id,
        )
        updates["name"] = name

    if "description" in changes:
        description = changes["description"]
        if not isinstance(description, str) or len(description) > 4000:
            raise BadInput("invalid description")
        updates["description"] = description

    if "tags" in changes:
        updates["tags"] = validate_tags(changes["tags"])

    if "ownerId" in changes:
        if not is_admin(cur.principal.site_role) and not access.can(
            db,
            cur.principal,
            kind.name,
            item,
            "ChangePermissions",
        ):
            raise Forbidden("not allowed")

        owner_id = changes["ownerId"]
        if not isinstance(owner_id, int) or isinstance(owner_id, bool):
            raise BadInput("invalid owner")

        site_user = (
            db.query(models.SiteUser)
            .filter(
                models.SiteUser.site_id == cur.site.id,
                models.SiteUser.user_id == owner_id,
            )
            .one_or_none()
        )
        if site_user is None or site_user.site_role in (
            "Unlicensed",
            "Viewer",
        ):
            raise BadInput("invalid owner")
        updates["owner_id"] = owner_id

    for attribute, value in updates.items():
        setattr(item, attribute, value)

    item.updated_at = models.utcnow()
    db.flush()
    return detail(db, cur, kind, item)


def move_item(
    db: Session,
    cur: Any,
    kind: Kind,
    item_id: int,
    project_id: int,
) -> dict:
    """Move content to another project and apply the permission transition."""
    kind = _resolve_kind(kind)
    item = load_item(db, cur, kind, item_id, need="ChangeHierarchy")

    destination = (
        db.query(models.Project)
        .filter(
            models.Project.id == project_id,
            models.Project.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if destination is None or destination.id not in access.visible_project_ids(
        db, cur.principal
    ):
        raise NotFound("not found")

    if "Write" not in access.capabilities(
        db, cur.principal, "project", destination
    ):
        raise Forbidden("not allowed")

    _ensure_name_available(
        db,
        kind,
        cur.site.id,
        destination.id,
        item.name,
        exclude_id=item.id,
    )

    source = db.get(models.Project, item.project_id)
    if source is None:
        raise NotFound("not found")

    source_locked = access.permission_source(db, source)[1]
    destination_locked = access.permission_source(db, destination)[1]

    if destination_locked:
        # The destination permission root's default template now applies.
        access.set_rules(db, cur.site.id, kind.scope, item.id, [])
    elif source_locked:
        # Content leaving a locked project receives the destination template.
        rules = access.get_rules(db, kind.default_scope, destination.id)
        access.set_rules(db, cur.site.id, kind.scope, item.id, rules)

    item.project_id = destination.id
    item.updated_at = models.utcnow()
    log_event(
        db,
        cur.site.id,
        cur.user.id,
        item_type=kind.name,
        item_id=item.id,
        action="move",
        detail={"name": item.name, "to": destination.id},
    )
    db.flush()
    return detail(db, cur, kind, item)


def delete_item(
    db: Session,
    cur: Any,
    kind: Kind,
    item_id: int,
) -> None:
    """Delete content and all dependent rows owned by that content."""
    kind = _resolve_kind(kind)
    item = load_item(db, cur, kind, item_id, need="Delete")

    if kind.name == "datasource":
        workbook_count = (
            db.query(models.WorkbookDataSource)
            .filter(
                models.WorkbookDataSource.datasource_id == item.id,
            )
            .count()
        )
        if workbook_count:
            raise Conflict("in use by %d workbooks" % workbook_count)

    log_event(
        db,
        cur.site.id,
        cur.user.id,
        item_type=kind.name,
        item_id=item.id,
        action="delete",
        detail={"name": item.name},
    )

    if kind.name == "workbook":
        _delete_rows(
            db,
            models.Comment,
            models.Comment.workbook_id == item.id,
        )
        _delete_rows(
            db,
            models.CustomView,
            models.CustomView.workbook_id == item.id,
        )
        _delete_rows(
            db,
            models.WorkbookDataSource,
            models.WorkbookDataSource.workbook_id == item.id,
        )
        _delete_rows(
            db,
            models.WorkbookView,
            models.WorkbookView.workbook_id == item.id,
        )

    revision_fk = getattr(kind.rev, kind.rev_fk)
    _delete_rows(db, kind.rev, revision_fk == item.id)
    _delete_rows(
        db,
        models.Favorite,
        models.Favorite.item_type == kind.name,
        models.Favorite.item_id == item.id,
    )
    _delete_rows(
        db,
        models.PermissionRule,
        models.PermissionRule.scope == kind.scope,
        models.PermissionRule.target_id == item.id,
    )

    db.delete(item)
    db.flush()
    return None
