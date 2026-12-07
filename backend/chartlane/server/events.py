# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Usage-event logging and queries for server content activity."""
from datetime import datetime
from typing import Any, List, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from .models import UsageEvent, User


ACTIONS = frozenset(
    {
        "view",
        "publish",
        "download",
        "edit",
        "delete",
        "move",
        "certify",
        "permissions",
        "denied",
        "task",
        "schedule",
    }
)
ITEM_TYPES = frozenset(
    {
        "workbook",
        "datasource",
        "project",
        "user",
        "group",
        "site",
        "task",
        "schedule",
        "job",
    }
)


def log_event(
    db: Session,
    site_id: int,
    user_id: Optional[int],
    action: str,
    item_type: str,
    item_id: int,
    detail: Any = None,
) -> UsageEvent:
    """Add and flush a usage event without committing the transaction."""
    if action not in ACTIONS:
        raise ValueError(
            "action must be one of: %s" % ", ".join(sorted(ACTIONS))
        )
    if item_type not in ITEM_TYPES:
        raise ValueError(
            "item_type must be one of: %s" % ", ".join(sorted(ITEM_TYPES))
        )

    payload = detail
    if payload is None:
        payload = {}
    elif isinstance(payload, str):
        payload = {"name": payload}
    elif isinstance(payload, dict):
        payload = dict(payload)

    event = UsageEvent(
        site_id=site_id,
        user_id=user_id,
        action=action,
        item_type=item_type,
        item_id=item_id,
        detail=payload,
    )
    db.add(event)
    db.flush()
    return event


def list_events(
    db: Session,
    site_id: int,
    user_id: Optional[int] = None,
    action: Optional[str] = None,
    item_type: Optional[str] = None,
    since: Optional[datetime] = None,
    until: Optional[datetime] = None,
    limit: int = 100,
    offset: int = 0,
) -> List[dict]:
    """Return a site's usage events, newest first, as API-shaped dictionaries."""
    limit = max(1, min(500, int(limit)))
    offset = max(0, int(offset))

    query = (
        db.query(UsageEvent, User.username)
        .outerjoin(User, UsageEvent.user_id == User.id)
        .filter(UsageEvent.site_id == site_id)
    )
    if user_id is not None:
        query = query.filter(UsageEvent.user_id == user_id)
    if action is not None:
        query = query.filter(UsageEvent.action == action)
    if item_type is not None:
        query = query.filter(UsageEvent.item_type == item_type)
    if since is not None:
        query = query.filter(UsageEvent.created_at >= since)
    if until is not None:
        query = query.filter(UsageEvent.created_at <= until)

    rows = (
        query.order_by(UsageEvent.created_at.desc(), UsageEvent.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [
        {
            "id": event.id,
            "userId": event.user_id,
            "userName": username if username is not None else "",
            "action": event.action,
            "itemType": event.item_type,
            "itemId": event.item_id,
            "detail": event.detail if event.detail is not None else {},
            "createdAt": event.created_at.isoformat(),
        }
        for event, username in rows
    ]


def recent_views(
    db: Session,
    site_id: int,
    user_id: int,
    limit: int = 20,
) -> List[Tuple[str, int, datetime]]:
    """Return each distinctly viewed item with its latest viewing time."""
    last_viewed = func.max(UsageEvent.created_at)
    rows = (
        db.query(UsageEvent.item_type, UsageEvent.item_id, last_viewed)
        .filter(
            UsageEvent.site_id == site_id,
            UsageEvent.user_id == user_id,
            UsageEvent.action == "view",
        )
        .group_by(UsageEvent.item_type, UsageEvent.item_id)
        .order_by(last_viewed.desc())
        .limit(max(0, int(limit)))
        .all()
    )
    return [(row[0], row[1], row[2]) for row in rows]
