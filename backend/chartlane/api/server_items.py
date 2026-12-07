# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for listing and managing published content items."""
from typing import Any, Dict, List, Optional

from fastapi import Body, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import access, content_list, content_manage, models
from chartlane.server.content_common import KINDS
from chartlane.server.errors import BadInput, Forbidden, NotFound


# The management service uses the older positional event-log invocation.
# Adapt that integration boundary once so its permission and rule-transition
# logic can be reused without duplicating it in the HTTP layer. Keyword-based
# calls pass through unchanged.
_manage_log_event = content_manage.log_event


def _manage_event_log(
    db: Session,
    cur: Any,
    *args: Any,
    **kwargs: Any,
) -> Any:
    if len(args) == 2 and "action" in kwargs:
        kwargs = dict(kwargs)
        kwargs.setdefault("item_type", args[0])
        kwargs.setdefault("item_id", args[1])
        args = ()
    return _manage_log_event(db, cur, *args, **kwargs)


content_manage.log_event = _manage_event_log

router = make_router()


def _require_object_body(body: Any) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise BadInput("Request body must be a JSON object")
    return body


def _require_project_id(data: Dict[str, Any]) -> int:
    project_id = data.get("projectId")
    if isinstance(project_id, bool) or not isinstance(project_id, int):
        raise BadInput("projectId must be an integer")
    return project_id


def _make_handlers(kind: Any):
    """Build routes whose content kind is fixed by the enclosing closure."""

    def list_route(
        project_id: Optional[int] = Query(None, alias="projectId"),
        q: Optional[str] = None,
        sort: str = "name",
        limit: int = 50,
        offset: int = 0,
        tags: Optional[List[str]] = Query(default=None, alias="tag"),
        owner_id: Optional[int] = Query(default=None, alias="ownerId"),
        certified: Optional[bool] = Query(default=None),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        return content_list.list_items(
            db,
            cur,
            kind,
            project_id=project_id,
            q=q,
            sort=sort,
            limit=limit,
            offset=offset,
            tags=tags,
            owner_id=owner_id,
            certified=(
                certified if kind.name == "datasource" else None
            ),
        )

    def patch_route(
        item_id: int,
        body: Any = Body(...),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        data = _require_object_body(body)
        changes = {
            key: data[key]
            for key in ("name", "description", "tags", "ownerId")
            if key in data
        }
        try:
            return content_manage.patch_item(
                db,
                cur,
                kind,
                item_id,
                changes,
            )
        except NotFound:
            if "ownerId" in changes:
                # Ownership administration has a distinct authorization
                # failure for writers of the containing project. Keep absent
                # and cross-site items indistinguishable from one another.
                item = (
                    db.query(kind.item)
                    .filter(
                        kind.item.id == item_id,
                        kind.item.site_id == cur.site.id,
                    )
                    .one_or_none()
                )
                if item is not None:
                    project = db.get(models.Project, item.project_id)
                    if project is not None and access.can(
                        db,
                        cur.principal,
                        "project",
                        project,
                        "Write",
                    ):
                        raise Forbidden("not allowed") from None
            raise

    def move_route(
        item_id: int,
        body: Any = Body(...),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        data = _require_object_body(body)
        project_id = _require_project_id(data)
        return content_manage.move_item(
            db,
            cur,
            kind,
            item_id,
            project_id,
        )

    def delete_route(
        item_id: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        content_manage.delete_item(db, cur, kind, item_id)
        return {"ok": True}

    return list_route, patch_route, move_route, delete_route


for prefix, kind_name in (
    ("workbooks", "workbook"),
    ("datasources", "datasource"),
):
    kind = KINDS[kind_name]
    list_handler, patch_handler, move_handler, delete_handler = _make_handlers(
        kind
    )

    # Only the bare collection path is defined here. Item detail GET routes
    # belong to server_content.py.
    router.add_api_route(
        "/%s" % prefix,
        list_handler,
        methods=["GET"],
    )
    router.add_api_route(
        "/%s/{item_id}" % prefix,
        patch_handler,
        methods=["PATCH"],
    )
    router.add_api_route(
        "/%s/{item_id}/move" % prefix,
        move_handler,
        methods=["POST"],
    )
    router.add_api_route(
        "/%s/{item_id}" % prefix,
        delete_handler,
        methods=["DELETE"],
    )


def certify_route(
    item_id: int,
    body: Any = Body(...),
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    data = _require_object_body(body)
    certified = data.get("certified")
    if not isinstance(certified, bool):
        raise BadInput("certified must be a boolean")
    return content_list.certify(
        db,
        cur,
        item_id,
        certified,
        note=data.get("note", ""),
    )


def usage_route(
    item_id: int,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    return content_list.usage(db, cur, item_id)


router.add_api_route(
    "/datasources/{item_id}/certify",
    certify_route,
    methods=["POST"],
)
router.add_api_route(
    "/datasources/{item_id}/usage",
    usage_route,
    methods=["GET"],
)
