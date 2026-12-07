# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Write-side publishing, revision, and data-source-link operations."""
import os
from typing import Any, Dict, List, Optional, Set, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from . import access, limits, models
from .content_common import (
    Kind,
    json_size,
    load_item,
    rebuild_views,
    validate_content,
    validate_name,
    validate_tags,
)
from .errors import BadInput, Conflict, Forbidden, NotFound
from .events import log_event
from .models import DataSource, Project, Workbook, WorkbookDataSource


def sync_links(
    db: Session,
    cur: Any,
    workbook: Workbook,
    content: Any,
) -> None:
    """Replace a workbook's published-data-source links from its content."""
    raw_entries = content.get("datasources") if isinstance(content, dict) else None
    datasource_ids: List[int] = []
    seen: Set[int] = set()

    if isinstance(raw_entries, list):
        for entry in raw_entries:
            if not isinstance(entry, dict):
                continue
            published = entry.get("published")
            if not isinstance(published, dict):
                continue
            datasource_id = published.get("id")
            if isinstance(datasource_id, bool) or not isinstance(datasource_id, int):
                continue
            if datasource_id not in seen:
                seen.add(datasource_id)
                datasource_ids.append(datasource_id)

    # Validate every reference before changing any existing links.
    for datasource_id in datasource_ids:
        datasource = (
            db.query(DataSource)
            .filter(
                DataSource.id == datasource_id,
                DataSource.site_id == cur.site.id,
            )
            .one_or_none()
        )
        if datasource is None:
            raise BadInput(
                "unknown published data source %s" % datasource_id
            )
        capabilities = access.capabilities(
            db, cur.principal, "datasource", datasource
        )
        if "Connect" not in capabilities:
            raise Forbidden(
                "no permission to connect to data source %s" % datasource_id
            )

    existing = (
        db.query(WorkbookDataSource)
        .filter(WorkbookDataSource.workbook_id == workbook.id)
        .all()
    )
    for link in existing:
        db.delete(link)
    db.flush()

    if datasource_ids:
        db.add_all(
            [
                WorkbookDataSource(
                    workbook_id=workbook.id,
                    datasource_id=datasource_id,
                )
                for datasource_id in datasource_ids
            ]
        )
    db.flush()


def _new_revision(
    db: Session,
    cur: Any,
    kind: Kind,
    item: Any,
    content: Dict[str, Any],
    comment: Optional[str],
) -> Any:
    """Add the next revision and update the item's derived fields."""
    if item.id is None:
        db.flush()

    number = (item.current_revision or 0) + 1
    size = json_size(content)
    revision = kind.rev(
        number=number,
        content=content,
        publisher_id=cur.user.id,
        size=size,
        comment=comment or "",
        **{kind.rev_fk: item.id},
    )
    db.add(revision)

    item.current_revision = number
    item.size = size
    item.updated_at = models.utcnow()
    db.flush()

    if kind.name == "workbook":
        rebuild_views(db, item, content)
        sync_links(db, cur, item, content)

    db.flush()

    if kind.name == "workbook" and os.environ.get("CHARTLANE_THUMBNAILS"):
        try:
            from chartlane.jobs import queue

            queue.enqueue(
                db,
                "thumbnail",
                {"workbookId": item.id, "revision": number},
                site_id=item.site_id,
                dedupe_key="thumb:%s:%s" % (item.id, number),
                priority=-1,
            )
        except Exception:
            # Thumbnail rendering is optional and must never block publishing.
            pass

    return revision


def publish(
    db: Session,
    cur: Any,
    kind: Kind,
    body: Dict[str, Any],
) -> Tuple[Any, bool]:
    """Publish a new item or add an overwrite revision to an existing item."""
    project = (
        db.query(Project)
        .filter(
            Project.id == body.get("projectId"),
            Project.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if project is None or project.id not in access.visible_project_ids(
        db, cur.principal
    ):
        raise NotFound("not found")
    if not access.can_publish_into(db, cur.principal, project):
        raise Forbidden("cannot publish here")

    name = validate_name(body.get("name"))
    tags_given = "tags" in body
    tags = validate_tags(body["tags"]) if tags_given else []
    content = validate_content(kind, body.get("content"))
    description = body.get("description", "") or ""
    comment = body.get("comment", "") or ""
    connection_type = body.get("connectionType", "") or ""
    overwrite = bool(body.get("overwrite", False))

    size = json_size(content)
    limits.check_content_size(cur.site.id, db, size)

    existing = (
        db.query(kind.item)
        .filter(
            kind.item.site_id == cur.site.id,
            kind.item.project_id == project.id,
            func.lower(kind.item.name) == name.lower(),
        )
        .one_or_none()
    )

    if existing is not None:
        if not overwrite:
            raise Conflict("already exists")
        if "Write" not in access.capabilities(
            db, cur.principal, kind.name, existing
        ):
            raise Forbidden("not allowed")

        item = existing
        if "description" in body:
            item.description = description
        if tags_given:
            item.tags = tags
        if kind.name == "datasource" and "connectionType" in body:
            item.connection_type = connection_type

        _new_revision(db, cur, kind, item, content, comment)
        created = False
    else:
        limits.check_new_item(db, cur.site.id, kind.name)

        values: Dict[str, Any] = {
            "site_id": cur.site.id,
            "project_id": project.id,
            "name": name,
            "description": description,
            "owner_id": cur.user.id,
            "current_revision": 0,
            "tags": tags,
        }
        if kind.name == "datasource":
            values["connection_type"] = connection_type

        item = kind.item(**values)
        db.add(item)
        db.flush()
        _new_revision(db, cur, kind, item, content, comment)
        created = True

        if access.permission_source(db, project)[1] is False:
            access.copy_default_rules(db, project, kind.scope, item)

    log_event(
        db,
        cur.site.id,
        cur.user.id,
        action="publish",
        item_type=kind.name,
        item_id=item.id,
        detail={"name": item.name},
    )
    db.flush()
    return item, created


def save_content(
    db: Session,
    cur: Any,
    kind: Kind,
    item_id: int,
    content: Any,
    comment: str = "",
) -> Any:
    """Save new content as the next revision of an existing item."""
    item = load_item(db, cur, kind, item_id, need="Write")
    validated = validate_content(kind, content)
    limits.check_content_size(cur.site.id, db, json_size(validated))
    _new_revision(db, cur, kind, item, validated, comment)
    return item


def restore_revision(
    db: Session,
    cur: Any,
    kind: Kind,
    item_id: int,
    number: int,
) -> Any:
    """Copy an existing revision into a new current revision."""
    item = load_item(db, cur, kind, item_id, need="Write")
    revision_fk = getattr(kind.rev, kind.rev_fk)
    revision = (
        db.query(kind.rev)
        .filter(
            revision_fk == item.id,
            kind.rev.number == number,
        )
        .one_or_none()
    )
    if revision is None:
        raise NotFound("revision not found")

    limits.check_content_size(cur.site.id, db, json_size(revision.content))
    _new_revision(
        db,
        cur,
        kind,
        item,
        revision.content,
        "Restored revision %s" % revision.number,
    )
    return item
