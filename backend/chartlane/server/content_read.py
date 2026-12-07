# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Read-side services for published workbooks and data sources."""
import json
from typing import Any, Dict, List, Optional, Tuple, Union

from sqlalchemy.orm import Session

from chartlane.jobs.models import Thumbnail

from .content_common import KINDS, Kind, load_item
from .errors import BadInput, NotFound
from .events import log_event
from .models import User
from .thumbnail import svg_thumbnail


KindRef = Union[str, Kind]


def _resolve_kind(kind: KindRef) -> Kind:
    if isinstance(kind, str):
        return KINDS[kind]
    return kind


def _revision(
    db: Session,
    kind: Kind,
    item: Any,
    revision: Optional[int],
) -> Any:
    """Load an item revision, defaulting to its current revision number."""
    number = item.current_revision if revision is None else revision
    revision_fk = getattr(kind.rev, kind.rev_fk)
    row = (
        db.query(kind.rev)
        .filter(
            revision_fk == item.id,
            kind.rev.number == number,
        )
        .one_or_none()
    )
    if row is None:
        raise NotFound("revision not found")
    return row


def get_content(
    db: Session,
    cur: Any,
    kind: KindRef,
    item_id: int,
    revision: Optional[int] = None,
) -> Dict[str, Any]:
    """Return the JSON content of the current or requested revision."""
    resolved_kind = _resolve_kind(kind)
    item = load_item(db, cur, resolved_kind, item_id, need="Read")
    return _revision(db, resolved_kind, item, revision).content


def list_revisions(
    db: Session,
    cur: Any,
    kind: KindRef,
    item_id: int,
) -> List[Dict[str, Any]]:
    """Return revision metadata, newest revision number first."""
    resolved_kind = _resolve_kind(kind)
    item = load_item(db, cur, resolved_kind, item_id, need="Read")
    revision_fk = getattr(resolved_kind.rev, resolved_kind.rev_fk)
    revisions = (
        db.query(resolved_kind.rev)
        .filter(revision_fk == item.id)
        .order_by(resolved_kind.rev.number.desc())
        .all()
    )

    publisher_ids = {revision.publisher_id for revision in revisions}
    publisher_names: Dict[int, str] = {}
    if publisher_ids:
        publisher_names = {
            user.id: user.username
            for user in db.query(User)
            .filter(User.id.in_(publisher_ids))
            .all()
        }

    return [
        {
            "number": revision.number,
            "publisherId": revision.publisher_id,
            "publisherName": publisher_names.get(revision.publisher_id, ""),
            "createdAt": revision.created_at.isoformat(),
            "size": revision.size,
            "comment": revision.comment or "",
            "current": revision.number == item.current_revision,
        }
        for revision in revisions
    ]


def download(
    db: Session,
    cur: Any,
    kind: KindRef,
    item_id: int,
    revision: Optional[int] = None,
    fmt: Optional[str] = None,
) -> Tuple[str, bytes]:
    """Serialize a revision for download and record the usage event (fmt twb/twbx: Tableau format, workbooks only)."""
    resolved_kind = _resolve_kind(kind)
    if fmt is not None and fmt not in ("json", "twb", "twbx"):
        raise BadInput("format must be json, twb or twbx")
    if fmt in ("twb", "twbx") and resolved_kind.name != KINDS["workbook"].name:
        raise BadInput("only workbooks can be downloaded as Tableau files")
    item = load_item(db, cur, resolved_kind, item_id, need="ExportXml")
    content = _revision(db, resolved_kind, item, revision).content

    safe_name = "".join(
        char if char.isalnum() or char in " .-_" else "_"
        for char in item.name
    )
    extension = (
        ".chartlanewb.json"
        if resolved_kind.name == KINDS["workbook"].name
        else ".chartlaneds.json"
    )
    if fmt in ("twb", "twbx"):
        from chartlane.exporter.service import export_workbook_bytes

        payload, _report = export_workbook_bytes(content, fmt, safe_name)
        extension = "." + fmt
    else:
        payload = json.dumps(content, indent=2, ensure_ascii=False).encode("utf-8")

    log_event(
        db,
        cur.site.id,
        cur.user.id,
        item_id=item.id,
        action="download",
        item_type=resolved_kind.name,
        detail={"name": item.name},
    )
    return safe_name + extension, payload


def _placeholder_svg(db: Session, kind: Kind, item: Any) -> str:
    """Build the SVG placeholder for an already authorized item."""
    if kind.name == KINDS["workbook"].name:
        content = _revision(db, kind, item, None).content
    else:
        content = {"name": item.name, "sheets": {}}
    return svg_thumbnail(content)


def thumbnail_svg(
    db: Session,
    cur: Any,
    kind: KindRef,
    item_id: int,
) -> str:
    """Return a deterministic SVG preview of readable content."""
    resolved_kind = _resolve_kind(kind)
    item = load_item(db, cur, resolved_kind, item_id, need="Read")
    return _placeholder_svg(db, resolved_kind, item)


def thumbnail(
    db: Session,
    cur: Any,
    kind: KindRef,
    item_id: int,
) -> Tuple[bytes, str]:
    """Return the current rendered thumbnail or the SVG placeholder."""
    resolved_kind = _resolve_kind(kind)
    item = load_item(db, cur, resolved_kind, item_id, need="Read")

    if resolved_kind.name == KINDS["workbook"].name:
        row = (
            db.query(Thumbnail)
            .filter(
                Thumbnail.workbook_id == item.id,
                Thumbnail.revision == item.current_revision,
            )
            .one_or_none()
        )
        if row is not None:
            return bytes(row.png), "image/png"

    svg = _placeholder_svg(db, resolved_kind, item)
    return svg.encode("utf-8"), "image/svg+xml"
