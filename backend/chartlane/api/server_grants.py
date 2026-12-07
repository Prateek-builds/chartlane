# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for inspecting and editing server permissions."""
from typing import Any, Callable, Dict, Optional, Tuple

from fastapi import Body, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import (
    Current,
    current,
    get_db,
    make_router,
)
from chartlane.server import grants


router = make_router()

PermissionHandler = Callable[..., Dict[str, Any]]


def _item_permission_handlers(
    item_type: str,
) -> Tuple[PermissionHandler, PermissionHandler, PermissionHandler]:
    """Build handlers with the item type fixed in each closure."""

    def get_item_permissions(
        item_id: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        return grants.get_permissions(db, cur, item_type, item_id)

    def put_item_permissions(
        item_id: int,
        payload: Any = Body(default=None),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        return grants.put_permissions(
            db,
            cur,
            item_type,
            item_id,
            payload,
        )

    def get_effective_permissions(
        item_id: int,
        user_id: Optional[int] = Query(default=None, alias="userId"),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        return grants.effective_permissions(
            db,
            cur,
            item_type,
            item_id,
            user_id,
        )

    return (
        get_item_permissions,
        put_item_permissions,
        get_effective_permissions,
    )


# Each iteration registers a concrete URL prefix. There is deliberately no
# /{kind}/... route that could accept unsupported item types or shadow other
# content routes.
for url_kind, item_type in (
    ("projects", "project"),
    ("workbooks", "workbook"),
    ("datasources", "datasource"),
):
    get_handler, put_handler, effective_handler = _item_permission_handlers(
        item_type
    )
    literal_prefix = "/" + url_kind
    permissions_path = literal_prefix + "/{item_id}/permissions"

    router.add_api_route(
        permissions_path,
        get_handler,
        methods=["GET"],
        name="get_%s_permissions" % item_type,
    )
    router.add_api_route(
        permissions_path,
        put_handler,
        methods=["PUT"],
        name="put_%s_permissions" % item_type,
    )
    router.add_api_route(
        permissions_path + "/effective",
        effective_handler,
        methods=["GET"],
        name="get_%s_effective_permissions" % item_type,
    )


def _default_permission_handlers(
    content_type: str,
) -> Tuple[PermissionHandler, PermissionHandler]:
    """Build default-template handlers for one content type."""

    def get_default_permissions(
        project_id: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        return grants.get_default_permissions(
            db,
            cur,
            project_id,
            content_type,
        )

    def put_default_permissions(
        project_id: int,
        payload: Any = Body(default=None),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        return grants.put_default_permissions(
            db,
            cur,
            project_id,
            content_type,
            payload,
        )

    return get_default_permissions, put_default_permissions


for url_kind, content_type in (
    ("workbooks", "workbook"),
    ("datasources", "datasource"),
):
    get_handler, put_handler = _default_permission_handlers(content_type)
    default_path = (
        "/projects/{project_id}/default-permissions/" + url_kind
    )

    router.add_api_route(
        default_path,
        get_handler,
        methods=["GET"],
        name="get_project_default_%s_permissions" % content_type,
    )
    router.add_api_route(
        default_path,
        put_handler,
        methods=["PUT"],
        name="put_project_default_%s_permissions" % content_type,
    )
