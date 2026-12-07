# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Content listing, data source usage, and certification services."""
from typing import Any, Dict, List, Optional, Set

from sqlalchemy import func
from sqlalchemy.orm import Session

from . import access, capabilities, content_common, events
from .errors import BadInput, Forbidden
from .models import Favorite, Project, Workbook, WorkbookDataSource


def list_items(
    db: Session,
    cur: Any,
    kind: content_common.Kind,
    project_id: Optional[int] = None,
    q: Optional[str] = None,
    sort: str = "name",
    limit: int = 50,
    offset: int = 0,
    tags: Optional[List[str]] = None,
    owner_id: Optional[int] = None,
    certified: Optional[bool] = None,
) -> Dict[str, Any]:
    """List readable content of one kind, with filtering and paging."""
    if sort not in ("name", "updated"):
        raise BadInput("invalid sort")

    try:
        limit = max(1, min(200, int(limit)))
        offset = max(0, int(offset))
    except (TypeError, ValueError):
        raise BadInput("invalid paging") from None

    requested_tags: Optional[Set[str]] = None
    if tags:
        if any(not isinstance(tag, str) for tag in tags):
            raise BadInput("invalid tag")
        requested_tags = {tag.lower() for tag in tags}

    readable = access.readable_ids(db, cur.principal, kind.name)
    model = kind.item
    query = db.query(model).filter(
        model.site_id == cur.site.id,
        model.id.in_(readable),
    )

    if project_id is not None:
        query = query.filter(model.project_id == project_id)

    if q is not None:
        if not isinstance(q, str):
            raise BadInput("invalid query")
        escaped = (
            q.replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        pattern = "%" + escaped.lower() + "%"
        query = query.filter(
            func.lower(model.name).like(pattern, escape="\\")
        )

    if owner_id is not None:
        query = query.filter(model.owner_id == owner_id)

    if certified is not None:
        if kind.name != "datasource":
            raise BadInput("certified is only valid for data sources")
        query = query.filter(model.certified == certified)

    if sort == "name":
        ordered = query.order_by(func.lower(model.name), model.id)
    else:
        ordered = query.order_by(model.updated_at.desc(), model.id.desc())

    if requested_tags is None:
        total = query.count()
        rows = ordered.offset(offset).limit(limit).all()
    else:
        # JSON array containment is not portable across the supported
        # databases, so tag matching and paging are performed in Python.
        matched_rows = []
        for item in ordered.all():
            item_tags = {
                tag.lower()
                for tag in (item.tags or [])
                if isinstance(tag, str)
            }
            if requested_tags.issubset(item_tags):
                matched_rows.append(item)
        total = len(matched_rows)
        rows = matched_rows[offset : offset + limit]

    # Fetch favourites once for the whole page rather than once per summary.
    favorite_rows = (
        db.query(Favorite.item_id)
        .filter(
            Favorite.user_id == cur.user.id,
            Favorite.site_id == cur.site.id,
            Favorite.item_type == kind.name,
        )
        .all()
    )
    favorites: Set[int] = {row[0] for row in favorite_rows}

    return {
        "items": [
            content_common.summary(
                db,
                cur,
                kind,
                item,
                favorites=favorites,
            )
            for item in rows
        ],
        "total": total,
    }


def usage(db: Session, cur: Any, datasource_id: int) -> Dict[str, Any]:
    """Return the readable workbooks using a data source and hide the rest."""
    kind = content_common.KINDS["datasource"]
    datasource = content_common.load_item(
        db,
        cur,
        kind,
        datasource_id,
        need="Read",
    )

    workbooks = (
        db.query(Workbook)
        .join(
            WorkbookDataSource,
            WorkbookDataSource.workbook_id == Workbook.id,
        )
        .filter(
            WorkbookDataSource.datasource_id == datasource.id,
            Workbook.site_id == cur.site.id,
        )
        .all()
    )

    readable = access.readable_ids(db, cur.principal, "workbook")
    visible = sorted(
        (workbook for workbook in workbooks if workbook.id in readable),
        key=lambda workbook: (workbook.name.lower(), workbook.id),
    )

    result = []
    for workbook in visible:
        project = db.get(Project, workbook.project_id)
        result.append(
            {
                "id": workbook.id,
                "name": workbook.name,
                "projectPath": (
                    access.project_path(db, project)
                    if project is not None
                    else ""
                ),
            }
        )

    return {
        "workbooks": result,
        "hidden": len(workbooks) - len(visible),
    }


def certify(
    db: Session,
    cur: Any,
    datasource_id: int,
    certified: bool,
    note: str = "",
) -> Dict[str, Any]:
    """Set or clear data source certification as an admin or project leader."""
    kind = content_common.KINDS["datasource"]
    datasource = content_common.load_item(
        db,
        cur,
        kind,
        datasource_id,
        need="Read",
    )

    allowed = capabilities.is_admin(cur.principal.site_role)
    if not allowed:
        project = db.get(Project, datasource.project_id)
        allowed = project is not None and access.is_leader(
            db,
            cur.principal,
            project,
        )
    if not allowed:
        raise Forbidden("only administrators and project leaders can certify")

    if note is None:
        note = ""
    if not isinstance(note, str):
        raise BadInput("invalid certification note")
    cleaned_note = note.strip()
    if len(cleaned_note) > 1000:
        raise BadInput("certification note must be at most 1000 characters")

    datasource.certified = bool(certified)
    datasource.certification_note = (
        cleaned_note if datasource.certified else ""
    )
    datasource.certified_by_id = (
        cur.user.id if datasource.certified else None
    )

    events.log_event(
        db,
        cur.site.id,
        cur.user.id,
        action="certify",
        item_type="datasource",
        item_id=datasource.id,
        detail={
            "name": datasource.name,
            "certified": bool(datasource.certified),
        },
    )
    db.flush()

    return content_common.detail(db, cur, kind, datasource)
