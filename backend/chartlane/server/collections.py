# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Collections: named sets of workbooks and data sources (create, add content, list)."""
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from . import access
from .errors import BadInput, Conflict, Forbidden, NotFound
from .models import Collection, CollectionItem
from .social import _ITEM_MODELS, _load_visible_item, _project_path, _thumbnail_url

ITEM_TYPES = ("workbook", "datasource")


def _dict(db: Session, cur: Any, collection: Collection) -> Dict[str, Any]:
    from .models import User

    owner = db.get(User, collection.owner_id)
    count = db.query(CollectionItem).filter(CollectionItem.collection_id == collection.id).count()
    return {
        "id": collection.id,
        "name": collection.name,
        "description": collection.description or "",
        "shared": bool(collection.shared),
        "ownerId": collection.owner_id,
        "ownerName": owner.display_name if owner else "",
        "itemCount": count,
        "mine": collection.owner_id == cur.user.id,
        "createdAt": collection.created_at.isoformat(),
    }


def _name(value: Any) -> str:
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 255:
        raise BadInput("Collection name must be between 1 and 255 characters")
    return value.strip()


def _load(db: Session, cur: Any, collection_id: int, owner_only: bool = False) -> Collection:
    collection = db.get(Collection, collection_id)
    if collection is None or collection.site_id != cur.site.id:
        raise NotFound("not found")
    if collection.owner_id != cur.user.id:
        if not collection.shared:
            raise NotFound("not found")          # private collections do not exist for others
        if owner_only:
            raise Forbidden("not allowed")
    return collection


def list_collections(db: Session, cur: Any) -> List[Dict[str, Any]]:
    rows = (
        db.query(Collection)
        .filter(Collection.site_id == cur.site.id)
        .filter((Collection.owner_id == cur.user.id) | (Collection.shared.is_(True)))
        .order_by(Collection.name, Collection.id)
        .all()
    )
    return [_dict(db, cur, row) for row in rows]


def create_collection(db: Session, cur: Any, body: Any) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise BadInput("invalid body")
    name = _name(body.get("name"))
    description = body.get("description") or ""
    shared = body.get("shared", False)
    if not isinstance(description, str) or len(description) > 2000 or not isinstance(shared, bool):
        raise BadInput("invalid collection")
    exists = db.query(Collection.id).filter(
        Collection.site_id == cur.site.id, Collection.owner_id == cur.user.id, Collection.name == name
    ).first()
    if exists:
        raise Conflict("You already have a collection with that name")
    collection = Collection(site_id=cur.site.id, owner_id=cur.user.id, name=name, description=description.strip(), shared=shared)
    db.add(collection)
    db.flush()
    return _dict(db, cur, collection)


def update_collection(db: Session, cur: Any, collection_id: int, body: Any) -> Dict[str, Any]:
    collection = _load(db, cur, collection_id, owner_only=True)
    if not isinstance(body, dict):
        raise BadInput("invalid body")
    if "name" in body:
        name = _name(body["name"])
        clash = db.query(Collection.id).filter(
            Collection.site_id == cur.site.id, Collection.owner_id == collection.owner_id, Collection.name == name, Collection.id != collection.id
        ).first()
        if clash:
            raise Conflict("You already have a collection with that name")
        collection.name = name
    if "description" in body:
        if not isinstance(body["description"], str) or len(body["description"]) > 2000:
            raise BadInput("invalid description")
        collection.description = body["description"].strip()
    if "shared" in body:
        if not isinstance(body["shared"], bool):
            raise BadInput("invalid shared")
        collection.shared = body["shared"]
    db.flush()
    return _dict(db, cur, collection)


def delete_collection(db: Session, cur: Any, collection_id: int) -> None:
    db.delete(_load(db, cur, collection_id, owner_only=True))
    db.flush()


def get_collection(db: Session, cur: Any, collection_id: int) -> Dict[str, Any]:
    """The collection with the items the caller may read; the others only count as hidden."""
    collection = _load(db, cur, collection_id)
    rows = db.query(CollectionItem).filter(CollectionItem.collection_id == collection.id).order_by(CollectionItem.created_at, CollectionItem.id).all()
    allowed_cache: Dict[str, Any] = {}
    items, hidden = [], 0
    for row in rows:
        item = _load_visible_item(db, cur, row.item_type, row.item_id, allowed_cache)
        if item is None:
            hidden += 1
            continue
        items.append(
            {
                "itemType": row.item_type,
                "itemId": item.id,
                "name": item.name,
                "projectPath": _project_path(db, row.item_type, item),
                "thumbnailUrl": _thumbnail_url(row.item_type, item.id),
            }
        )
    result = _dict(db, cur, collection)
    result["items"] = items
    result["hiddenCount"] = hidden
    return result


def add_item(db: Session, cur: Any, collection_id: int, body: Any) -> Dict[str, Any]:
    collection = _load(db, cur, collection_id, owner_only=True)
    if not isinstance(body, dict) or body.get("itemType") not in ITEM_TYPES or not isinstance(body.get("itemId"), int):
        raise BadInput("itemType (workbook or datasource) and itemId are required")
    item_type, item_id = body["itemType"], body["itemId"]
    item = _load_visible_item(db, cur, item_type, item_id, {})
    if item is None:
        raise NotFound("not found")                # only content the caller can read can be collected
    if not db.query(CollectionItem.id).filter_by(collection_id=collection.id, item_type=item_type, item_id=item_id).first():
        db.add(CollectionItem(collection_id=collection.id, item_type=item_type, item_id=item_id))
        db.flush()
    return get_collection(db, cur, collection.id)


def remove_item(db: Session, cur: Any, collection_id: int, item_type: str, item_id: int) -> Dict[str, Any]:
    collection = _load(db, cur, collection_id, owner_only=True)
    db.query(CollectionItem).filter_by(collection_id=collection.id, item_type=item_type, item_id=item_id).delete()
    db.flush()
    return get_collection(db, cur, collection.id)
