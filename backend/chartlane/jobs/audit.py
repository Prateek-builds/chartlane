# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Audit-trail logging for schedule and task changes."""
from typing import Any

from sqlalchemy.orm import Session

from chartlane.server import events


def log_change(
    db: Session,
    cur: Any,
    item_type: str,
    item_id: int,
    change: str,
    name: str,
) -> None:
    """Log a created, updated, deleted, or run change without committing."""
    events.log_event(
        db,
        cur.site.id,
        cur.user.id,
        action=item_type,
        item_type=item_type,
        item_id=item_id,
        detail={"change": change, "name": name},
    )
