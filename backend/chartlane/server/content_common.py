# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared validation, loading, and serialization for published content."""
import json
import unicodedata
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set, Tuple

from sqlalchemy.orm import Session

from . import access
from .errors import BadInput, Forbidden, NotFound, TooLarge
from .models import (
    DataSource,
    DataSourceRevision,
    Favorite,
    Project,
    User,
    Workbook,
    WorkbookDataSource,
    WorkbookRevision,
    WorkbookView,
)


MAX_CONTENT_BYTES = 50 * 1024 * 1024


@dataclass(frozen=True)
class Kind:
    name: str
    path: str
    item: Any
    rev: Any
    rev_fk: str
    scope: str
    default_scope: str


KINDS: Dict[str, Kind] = {
    "workbook": Kind(
        name="workbook",
        path="workbooks",
        item=Workbook,
        rev=WorkbookRevision,
        rev_fk="workbook_id",
        scope="workbook",
        default_scope="default_workbook",
    ),
    "datasource": Kind(
        name="datasource",
        path="datasources",
        item=DataSource,
        rev=DataSourceRevision,
        rev_fk="datasource_id",
        scope="datasource",
        default_scope="default_datasource",
    ),
}


def kind_for_path(path: str) -> Kind:
    """Return the content kind registered for an API path segment."""
    for kind in KINDS.values():
        if kind.path == path:
            return kind
    raise KeyError(path)


def json_size(content: Any) -> int:
    """Return the UTF-8 size of the compact JSON representation."""
    encoded = json.dumps(content, separators=(",", ":")).encode("utf-8")
    return len(encoded)


def validate_name(name: Any) -> str:
    """Validate and normalize a workbook or data source name."""
    if not isinstance(name, str):
        raise BadInput("invalid name")
    cleaned = name.strip()
    if (
        not 1 <= len(cleaned) <= 255
        or any(unicodedata.category(char) == "Cc" for char in cleaned)
    ):
        raise BadInput("invalid name")
    return cleaned


def validate_tags(tags: Any) -> List[str]:
    """Validate tags, preserving first occurrence order after deduplication."""
    if not isinstance(tags, list) or len(tags) > 20:
        raise BadInput("invalid tags")

    result: List[str] = []
    for raw_tag in tags:
        if not isinstance(raw_tag, str):
            raise BadInput("invalid tags")
        tag = raw_tag.strip()
        if not tag or len(tag) > 64:
            raise BadInput("invalid tags")
        if tag not in result:
            result.append(tag)
    return result


def validate_content(kind: Kind, content: Any) -> Dict[str, Any]:
    """Validate the content envelope and enforce the publish size limit."""
    if kind.name == "workbook":
        if not isinstance(content, dict) or not isinstance(
            content.get("sheets"), dict
        ):
            raise BadInput(
                "workbook content must be an object with a sheets mapping"
            )
    elif not isinstance(content, dict):
        raise BadInput("datasource content must be an object")

    if json_size(content) > MAX_CONTENT_BYTES:
        raise TooLarge("content exceeds 50 MB")
    if kind.name == "datasource":
        # One choke point for every route that stores a data source (server publish, REST, connect, importer):
        # fill in / validate connection.identity at save time instead of failing at the first query.
        from chartlane.connectors.identity_default import normalise_datasource_content

        content = normalise_datasource_content(content)
    return content


def load_item(
    db: Session,
    cur: Any,
    kind: Kind,
    item_id: int,
    need: Optional[str] = None,
) -> Any:
    """Load readable site content, optionally requiring another capability."""
    item = (
        db.query(kind.item)
        .filter(
            kind.item.id == item_id,
            kind.item.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if item is None:
        raise NotFound("not found")

    capabilities = access.capabilities(db, cur.principal, kind.name, item)
    if "Read" not in capabilities:
        raise NotFound("not found")
    if need is not None and need not in capabilities:
        raise Forbidden("not allowed")
    return item


def rebuild_views(db: Session, workbook: Workbook, content: Any) -> None:
    """Replace a workbook's materialized view list from its JSON content."""
    raw_sheets = content.get("sheets") if isinstance(content, dict) else None
    raw_dashboards = (
        content.get("dashboards") if isinstance(content, dict) else None
    )
    sheets = raw_sheets if isinstance(raw_sheets, dict) else {}
    dashboards = raw_dashboards if isinstance(raw_dashboards, dict) else {}

    raw_order = content.get("order") if isinstance(content, dict) else None
    order = raw_order if isinstance(raw_order, (list, tuple)) else []

    ordered: List[Tuple[str, str]] = []
    seen: Set[str] = set()

    for name in order:
        if not isinstance(name, str) or name in seen:
            continue
        if name in sheets:
            view_kind = "sheet"
        elif name in dashboards:
            view_kind = "dashboard"
        else:
            continue
        ordered.append((name, view_kind))
        seen.add(name)

    for name in sheets:
        if isinstance(name, str) and name not in seen:
            ordered.append((name, "sheet"))
            seen.add(name)
    for name in dashboards:
        if isinstance(name, str) and name not in seen:
            ordered.append((name, "dashboard"))
            seen.add(name)

    existing = (
        db.query(WorkbookView)
        .filter(WorkbookView.workbook_id == workbook.id)
        .all()
    )
    kept_tags = {view.name: list(view.tags or []) for view in existing}
    for view in existing:
        db.delete(view)
    db.flush()

    db.add_all(
        [
            WorkbookView(
                workbook_id=workbook.id,
                name=name,
                kind=view_kind,
                position=position,
                tags=kept_tags.get(name, []),
            )
            for position, (name, view_kind) in enumerate(ordered)
        ]
    )
    db.flush()


def summary(
    db: Session,
    cur: Any,
    kind: Kind,
    item: Any,
    favorites: Optional[Set[int]] = None,
) -> Dict[str, Any]:
    """Serialize a workbook or data source list summary."""
    project = db.get(Project, item.project_id)
    owner = db.get(User, item.owner_id)

    if favorites is not None:
        favorite = item.id in favorites
    else:
        favorite = (
            db.query(Favorite.id)
            .filter(
                Favorite.user_id == cur.principal.user_id,
                Favorite.site_id == cur.site.id,
                Favorite.item_type == kind.name,
                Favorite.item_id == item.id,
            )
            .first()
            is not None
        )

    if kind.name == "workbook":
        view_count = (
            db.query(WorkbookView)
            .filter(WorkbookView.workbook_id == item.id)
            .count()
        )
    else:
        view_count = 0

    result: Dict[str, Any] = {
        "id": item.id,
        "name": item.name,
        "description": item.description or "",
        "projectId": item.project_id,
        "projectPath": (
            access.project_path(db, project) if project is not None else ""
        ),
        "ownerId": item.owner_id,
        "ownerName": owner.display_name if owner is not None else "",
        "updatedAt": item.updated_at.isoformat(),
        "currentRevision": item.current_revision,
        "tags": list(item.tags or []),
        "viewCount": view_count,
        "favorite": bool(favorite),
        "thumbnailUrl": "/api/server/%s/%s/thumbnail" % (kind.path, item.id),
    }

    if kind.name == "workbook":
        result["thumbnailUrl"] += "?rev=%s" % item.current_revision

    if kind.name == "datasource":
        try:
            from chartlane.jobs.extract_info import extract_info
        except ImportError:
            extract_info = None

        result.update(
            {
                "connectionType": item.connection_type or "",
                "certified": bool(item.certified),
                "certificationNote": item.certification_note or "",
                "certifiedById": item.certified_by_id,
                "extract": (
                    extract_info(db, item)
                    if extract_info is not None
                    else None
                ),
            }
        )
    return result


def detail(db: Session, cur: Any, kind: Kind, item: Any) -> Dict[str, Any]:
    """Serialize an item summary together with its detail-only fields."""
    result = summary(db, cur, kind, item)
    result["capabilities"] = sorted(
        access.capabilities(db, cur.principal, kind.name, item)
    )

    revision_fk = getattr(kind.rev, kind.rev_fk)
    result["revisions"] = (
        db.query(kind.rev)
        .filter(revision_fk == item.id)
        .count()
    )

    if kind.name == "datasource":
        try:
            from chartlane.jobs.extract_info import extract_info
        except ImportError:
            result["extract"] = None
        else:
            result["extract"] = extract_info(db, item)

    if kind.name == "workbook":
        views = (
            db.query(WorkbookView)
            .filter(WorkbookView.workbook_id == item.id)
            .order_by(WorkbookView.position, WorkbookView.id)
            .all()
        )
        result["views"] = [
            {
                "name": view.name,
                "kind": view.kind,
                "position": view.position,
                "tags": list(view.tags or []),
            }
            for view in views
        ]

        link_rows = (
            db.query(WorkbookDataSource.datasource_id)
            .filter(WorkbookDataSource.workbook_id == item.id)
            .all()
        )
        datasource_ids = [row[0] for row in link_rows]
        if datasource_ids:
            datasources = (
                db.query(DataSource)
                .filter(DataSource.id.in_(datasource_ids))
                .order_by(DataSource.id)
                .all()
            )
        else:
            datasources = []

        result["usesDatasources"] = [
            {
                "id": datasource.id,
                "name": datasource.name,
                "certified": bool(datasource.certified),
                "accessible": "Read"
                in access.capabilities(
                    db, cur.principal, "datasource", datasource
                ),
            }
            for datasource in datasources
        ]

    return result
