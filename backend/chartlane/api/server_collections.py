# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Collections routes."""
from typing import Any, Dict

from fastapi import Body, Depends
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import collections

router = make_router()


@router.get("/collections")
def list_collections(cur: Current = Depends(current), db: Session = Depends(get_db)):
    return collections.list_collections(db, cur)


@router.post("/collections", status_code=201)
def create_collection(body: Dict[str, Any] = Body(...), cur: Current = Depends(current), db: Session = Depends(get_db)):
    return collections.create_collection(db, cur, body)


@router.get("/collections/{collection_id}")
def get_collection(collection_id: int, cur: Current = Depends(current), db: Session = Depends(get_db)):
    return collections.get_collection(db, cur, collection_id)


@router.patch("/collections/{collection_id}")
def update_collection(collection_id: int, body: Dict[str, Any] = Body(...), cur: Current = Depends(current), db: Session = Depends(get_db)):
    return collections.update_collection(db, cur, collection_id, body)


@router.delete("/collections/{collection_id}")
def delete_collection(collection_id: int, cur: Current = Depends(current), db: Session = Depends(get_db)):
    collections.delete_collection(db, cur, collection_id)
    return {"ok": True}


@router.post("/collections/{collection_id}/items")
def add_item(collection_id: int, body: Dict[str, Any] = Body(...), cur: Current = Depends(current), db: Session = Depends(get_db)):
    return collections.add_item(db, cur, collection_id, body)


@router.delete("/collections/{collection_id}/items/{item_type}/{item_id}")
def remove_item(collection_id: int, item_type: str, item_id: int, cur: Current = Depends(current), db: Session = Depends(get_db)):
    return collections.remove_item(db, cur, collection_id, item_type, item_id)
