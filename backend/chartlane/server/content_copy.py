# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Save-copy operations for published workbooks and data sources."""
from copy import deepcopy
from typing import Any, Dict, Optional, Union

from sqlalchemy.orm import Session

from .content_common import KINDS, Kind, load_item
from .content_publish import publish
from .content_read import get_content
from .events import log_event
from .models import UsageEvent


KindRef = Union[str, Kind]


def _resolve_kind(kind: KindRef) -> Kind:
    if isinstance(kind, str):
        return KINDS[kind]
    return kind


def _free_copy_name(
    db: Session,
    cur: Any,
    kind: Kind,
    project_id: int,
    source_name: str,
) -> str:
    """Return the first available copy name in the destination project."""
    rows = (
        db.query(kind.item.name)
        .filter(
            kind.item.site_id == cur.site.id,
            kind.item.project_id == project_id,
        )
        .all()
    )
    taken = {row[0].lower() for row in rows}

    number = 1
    while True:
        suffix = " (copy)" if number == 1 else " (copy %d)" % number
        candidate = source_name + suffix
        if candidate.lower() not in taken:
            return candidate
        number += 1


def _record_copy_source(
    db: Session,
    cur: Any,
    kind: Kind,
    item: Any,
    source_id: int,
) -> None:
    """Add the source id to the publish event emitted for the new item."""
    detail = {"name": item.name, "copiedFrom": source_id}
    event = (
        db.query(UsageEvent)
        .filter(
            UsageEvent.site_id == cur.site.id,
            UsageEvent.user_id == cur.user.id,
            UsageEvent.item_type == kind.name,
            UsageEvent.item_id == item.id,
            UsageEvent.action == "publish",
        )
        .order_by(UsageEvent.id.desc())
        .first()
    )

    if event is None:
        log_event(
            db,
            cur.site.id,
            cur.user.id,
            action="publish",
            item_type=kind.name,
            item_id=item.id,
            detail=detail,
        )
    else:
        # publish() has already logged the operation. Enrich that event rather
        # than recording two publish events for a single copy.
        event.detail = detail
    db.flush()


def copy_item(
    db: Session,
    cur: Any,
    kind: KindRef,
    item_id: int,
    name: Optional[str] = None,
    project_id: Optional[int] = None,
) -> Any:
    """Publish a caller-owned copy of an item's current revision.

    The source must be readable and exportable. Destination visibility,
    publish permission, explicit-name conflicts, content limits, default
    permissions, and workbook data-source Connect checks are enforced by the
    normal publish path.
    """
    resolved_kind = _resolve_kind(kind)
    source = load_item(db, cur, resolved_kind, item_id, need="ExportXml")
    content = get_content(db, cur, resolved_kind, item_id)

    destination_id = source.project_id if project_id is None else project_id
    copy_name = name
    if copy_name is None:
        copy_name = _free_copy_name(
            db,
            cur,
            resolved_kind,
            destination_id,
            source.name,
        )

    body: Dict[str, Any] = {
        "name": copy_name,
        "projectId": destination_id,
        "content": deepcopy(content),
        "description": source.description or "",
        "tags": list(source.tags or []),
    }
    if resolved_kind.name == "datasource":
        body["connectionType"] = source.connection_type or ""

    item, _created = publish(db, cur, resolved_kind, body)
    _record_copy_source(db, cur, resolved_kind, item, source.id)
    return item
