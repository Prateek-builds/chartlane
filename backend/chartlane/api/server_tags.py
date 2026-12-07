# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tag catalogue API for readable workbooks and data sources."""
from typing import Any, Dict, List

from fastapi import Body, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import tags

router = make_router()


@router.get("/tags")
def list_tags(
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
    type: str = "workbook",
) -> List[dict]:
    """List tags and their counts on content readable by the caller."""
    return tags.tag_counts(db, cur, type)


@router.put("/workbooks/{workbook_id}/views/{view}/tags")
def put_view_tags(
    workbook_id: int,
    view: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    """Replace the tags of a view (Write on the workbook)."""
    return tags.set_view_tags(db, cur, workbook_id, view, body.get("tags"))
