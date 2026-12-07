# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for favourites, recents, and client usage events."""
from typing import Any, Dict, List

from fastapi import Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import social


router = make_router()


class UsageBody(BaseModel):
    itemType: str
    itemId: int
    action: str


@router.get("/favorites")
def get_favorites(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    return social.list_favorites(db, cur)


@router.put("/favorites/{item_type}/{item_id}")
def put_favorite(
    item_type: str,
    item_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    social.add_favorite(db, cur, item_type, item_id)
    return {"ok": True}


@router.delete("/favorites/{item_type}/{item_id}")
def delete_favorite(
    item_type: str,
    item_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    social.remove_favorite(db, cur, item_type, item_id)
    return {"ok": True}


@router.get("/recents")
def get_recents(
    limit: int = 20,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    return social.list_recents(db, cur, limit)


@router.post("/usage")
def post_usage(
    body: UsageBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    social.log_view(
        db,
        cur,
        body.itemType,
        body.itemId,
        body.action,
    )
    return {"ok": True}
