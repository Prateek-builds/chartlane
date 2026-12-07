# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Favourites, recent content, and client-initiated view logging."""
from typing import Any, Dict, List, Optional, Set

from sqlalchemy import func
from sqlalchemy.orm import Session

from . import access, events
from .errors import BadInput, NotFound
from .models import DataSource, Favorite, Project, Workbook


_ITEM_MODELS = {
    "workbook": Workbook,
    "datasource": DataSource,
    "project": Project,
}
_THUMBNAIL_PATHS = {
    "workbook": "workbooks",
    "datasource": "datasources",
}


def _validate_item_type(item_type: Any) -> str:
    if not isinstance(item_type, str) or item_type not in _ITEM_MODELS:
        raise BadInput("invalid item type")
    return item_type


def _check_item(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
) -> Any:
    """Load an item in the current site and require that it be visible."""
    item_type = _validate_item_type(item_type)
    model = _ITEM_MODELS[item_type]
    item = (
        db.query(model)
        .filter(
            model.id == item_id,
            model.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if item is None:
        raise NotFound("not found")

    if item_type == "project":
        allowed_ids = access.visible_project_ids(db, cur.principal)
    else:
        allowed_ids = access.readable_ids(db, cur.principal, item_type)

    if item.id not in allowed_ids:
        raise NotFound("not found")
    return item


def _allowed_ids(db: Session, cur: Any, item_type: str) -> Set[int]:
    if item_type == "project":
        return access.visible_project_ids(db, cur.principal)
    return access.readable_ids(db, cur.principal, item_type)


def _load_visible_item(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
    allowed_cache: Dict[str, Set[int]],
) -> Optional[Any]:
    """Load an item for a listing, returning None for stale or inaccessible rows."""
    if item_type not in _ITEM_MODELS:
        return None
    if item_type not in allowed_cache:
        allowed_cache[item_type] = _allowed_ids(db, cur, item_type)
    if item_id not in allowed_cache[item_type]:
        return None

    model = _ITEM_MODELS[item_type]
    return (
        db.query(model)
        .filter(
            model.id == item_id,
            model.site_id == cur.site.id,
        )
        .one_or_none()
    )


def _project_path(db: Session, item_type: str, item: Any) -> str:
    if item_type == "project":
        return access.project_path(db, item)

    project = db.get(Project, item.project_id)
    if project is None or project.site_id != item.site_id:
        return ""
    return access.project_path(db, project)


def _thumbnail_url(item_type: str, item_id: int) -> Optional[str]:
    path = _THUMBNAIL_PATHS.get(item_type)
    if path is None:
        return None
    return "/api/server/%s/%s/thumbnail" % (path, item_id)


def add_favorite(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
) -> None:
    """Add a favourite if it is not already present."""
    item = _check_item(db, cur, item_type, item_id)
    existing = (
        db.query(Favorite)
        .filter(
            Favorite.user_id == cur.user.id,
            Favorite.site_id == cur.site.id,
            Favorite.item_type == item_type,
            Favorite.item_id == item.id,
        )
        .one_or_none()
    )
    if existing is not None:
        return

    max_position = (
        db.query(func.max(Favorite.position))
        .filter(
            Favorite.user_id == cur.user.id,
            Favorite.site_id == cur.site.id,
        )
        .scalar()
    )
    position = 1 if max_position is None else int(max_position) + 1
    db.add(
        Favorite(
            user_id=cur.user.id,
            site_id=cur.site.id,
            item_type=item_type,
            item_id=item.id,
            position=position,
        )
    )
    db.flush()


def remove_favorite(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
) -> None:
    """Remove a favourite, doing nothing when the favourite is absent."""
    item = _check_item(db, cur, item_type, item_id)
    favorite = (
        db.query(Favorite)
        .filter(
            Favorite.user_id == cur.user.id,
            Favorite.site_id == cur.site.id,
            Favorite.item_type == item_type,
            Favorite.item_id == item.id,
        )
        .one_or_none()
    )
    if favorite is None:
        return
    db.delete(favorite)
    db.flush()


def list_favorites(db: Session, cur: Any) -> List[Dict[str, Any]]:
    """Return the user's favourites that are still readable or visible."""
    favorites = (
        db.query(Favorite)
        .filter(
            Favorite.user_id == cur.user.id,
            Favorite.site_id == cur.site.id,
        )
        .order_by(
            Favorite.position.asc(),
            Favorite.created_at.asc(),
            Favorite.id.asc(),
        )
        .all()
    )

    allowed_cache: Dict[str, Set[int]] = {}
    result: List[Dict[str, Any]] = []
    for favorite in favorites:
        item = _load_visible_item(
            db,
            cur,
            favorite.item_type,
            favorite.item_id,
            allowed_cache,
        )
        if item is None:
            continue
        result.append(
            {
                "itemType": favorite.item_type,
                "itemId": item.id,
                "name": item.name,
                "projectPath": _project_path(
                    db, favorite.item_type, item
                ),
                "thumbnailUrl": _thumbnail_url(
                    favorite.item_type, item.id
                ),
            }
        )
    return result


def log_view(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
    action: str,
) -> None:
    """Record a client view after validating the action and item access."""
    if action != "view":
        raise BadInput("action must be 'view'")
    item = _check_item(db, cur, item_type, item_id)
    events.log_event(
        db,
        cur.site.id,
        cur.user.id,
        "view",
        item_type,
        item.id,
        {"name": item.name},
    )


def list_recents(
    db: Session,
    cur: Any,
    limit: int = 20,
) -> List[Dict[str, Any]]:
    """Return recently viewed items, omitting deleted and inaccessible items."""
    try:
        parsed_limit = int(limit)
    except (TypeError, ValueError):
        raise BadInput("invalid limit") from None
    parsed_limit = max(1, min(100, parsed_limit))

    rows = events.recent_views(
        db,
        cur.site.id,
        cur.user.id,
        parsed_limit * 3,
    )
    allowed_cache: Dict[str, Set[int]] = {}
    result: List[Dict[str, Any]] = []

    for item_type, item_id, viewed_at in rows:
        if len(result) >= parsed_limit:
            break
        item = _load_visible_item(
            db,
            cur,
            item_type,
            item_id,
            allowed_cache,
        )
        if item is None:
            continue
        result.append(
            {
                "itemType": item_type,
                "itemId": item.id,
                "name": item.name,
                "projectPath": _project_path(db, item_type, item),
                "viewedAt": viewed_at.isoformat(),
            }
        )
    return result
