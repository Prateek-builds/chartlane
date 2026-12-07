# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tag catalogue aggregation for readable server content."""
from typing import Dict, List, Set

from sqlalchemy.orm import Session

from . import access, models
from .errors import BadInput


def tag_counts(db: Session, cur, kind_name: str) -> List[dict]:
    """Return tag counts for content readable by the current principal.

    Tags are grouped case-insensitively. The spelling from the first readable
    item is retained, and each item contributes at most one count per tag.
    """
    if kind_name == "view":
        return _view_tag_counts(db, cur)
    if kind_name == "workbook":
        model = models.Workbook
    elif kind_name == "datasource":
        model = models.DataSource
    else:
        raise BadInput("type must be workbook, datasource or view")

    readable = access.readable_ids(db, cur.principal, kind_name)
    if not readable:
        return []

    rows = (
        db.query(model)
        .filter(model.id.in_(readable))
        .order_by(model.id.asc())
        .all()
    )

    counts: Dict[str, int] = {}
    labels: Dict[str, str] = {}
    for row in rows:
        seen_on_item: Set[str] = set()
        for tag in row.tags or []:
            key = tag.lower()
            if key in seen_on_item:
                continue
            seen_on_item.add(key)
            if key not in counts:
                labels[key] = tag
                counts[key] = 0
            counts[key] += 1

    ordered_keys = sorted(counts, key=lambda key: (-counts[key], key))
    return [
        {"tag": labels[key], "count": counts[key]}
        for key in ordered_keys
    ]


def _view_tag_counts(db: Session, cur) -> List[dict]:
    readable = access.readable_ids(db, cur.principal, "workbook")
    if not readable:
        return []
    counts: Dict[str, int] = {}
    labels: Dict[str, str] = {}
    for view in db.query(models.WorkbookView).filter(models.WorkbookView.workbook_id.in_(readable)).order_by(models.WorkbookView.id).all():
        seen: Set[str] = set()
        for tag in view.tags or []:
            key = tag.lower()
            if key in seen:
                continue
            seen.add(key)
            labels.setdefault(key, tag)
            counts[key] = counts.get(key, 0) + 1
    return [{"tag": labels[k], "count": counts[k]} for k in sorted(counts, key=lambda k: (-counts[k], k))]


def set_view_tags(db: Session, cur, workbook_id: int, view_name: str, tags) -> dict:
    """Replace the tags of one view of a workbook the caller can write."""
    from .content_common import KINDS, load_item, validate_tags
    from .errors import NotFound

    workbook = load_item(db, cur, KINDS["workbook"], workbook_id, need="Write")
    view = (
        db.query(models.WorkbookView)
        .filter(models.WorkbookView.workbook_id == workbook.id, models.WorkbookView.name == view_name)
        .one_or_none()
    )
    if view is None:
        raise NotFound("not found")
    view.tags = validate_tags(tags)
    db.flush()
    return {"name": view.name, "kind": view.kind, "position": view.position, "tags": list(view.tags)}
