# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for publishing and reading workbooks and data sources."""
from typing import Any, Dict, Optional

from fastapi import Body, Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server.capabilities import can_publish
from chartlane.server.content_common import KINDS, Kind, detail, load_item
from chartlane.server.content_publish import publish, restore_revision, save_content
from chartlane.server.content_read import (
    download,
    get_content,
    list_revisions,
    thumbnail,
)
from chartlane.server.errors import BadInput, Forbidden


router = make_router()


def _require_object_body(body: Any) -> Dict[str, Any]:
    if not isinstance(body, dict):
        raise BadInput("Request body must be a JSON object")
    return body


def _make_handlers(kind: Kind):
    """Build endpoints whose content kind is fixed by closure."""

    def publish_route(
        body: Dict[str, Any] = Body(...),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        data = _require_object_body(body)
        # A role that can never publish receives a consistent authorization
        # response even when the destination project is not visible to it.
        if not can_publish(cur.principal.site_role):
            raise Forbidden("cannot publish here")
        item, _created = publish(db, cur, kind, data)
        return detail(db, cur, kind, item)

    def detail_route(
        item_id: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        item = load_item(db, cur, kind, item_id, need="Read")
        return detail(db, cur, kind, item)

    def content_route(
        item_id: int,
        revision: Optional[int] = None,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        return get_content(
            db,
            cur,
            kind,
            item_id,
            revision=revision,
        )

    def save_content_route(
        item_id: int,
        body: Dict[str, Any] = Body(...),
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        data = _require_object_body(body)
        item = save_content(
            db,
            cur,
            kind,
            item_id,
            data.get("content"),
            comment=data.get("comment", "") or "",
        )
        return detail(db, cur, kind, item)

    def revisions_route(
        item_id: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        return list_revisions(db, cur, kind, item_id)

    def restore_route(
        item_id: int,
        number: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        item = restore_revision(db, cur, kind, item_id, number)
        return detail(db, cur, kind, item)

    def download_route(
        item_id: int,
        revision: Optional[int] = None,
        format: Optional[str] = None,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        filename, payload = download(
            db,
            cur,
            kind,
            item_id,
            revision=revision,
            fmt=format,
        )
        return Response(
            content=payload,
            media_type={"twb": "application/xml", "twbx": "application/zip"}.get(format or "", "application/json"),
            headers={
                "Content-Disposition": (
                    'attachment; filename="%s"' % filename
                )
            },
        )

    def thumbnail_route(
        item_id: int,
        cur: Current = Depends(current),
        db: Session = Depends(get_db),
    ):
        body, mimetype = thumbnail(db, cur, kind, item_id)
        return Response(
            content=body,
            media_type=mimetype,
            headers={"Cache-Control": "private, max-age=60"},
        )

    return (
        publish_route,
        detail_route,
        content_route,
        save_content_route,
        revisions_route,
        restore_route,
        download_route,
        thumbnail_route,
    )


for prefix, kind_name in (
    ("workbooks", "workbook"),
    ("datasources", "datasource"),
):
    kind = KINDS[kind_name]
    (
        publish_handler,
        detail_handler,
        content_handler,
        save_content_handler,
        revisions_handler,
        restore_handler,
        download_handler,
        thumbnail_handler,
    ) = _make_handlers(kind)

    router.add_api_route(
        "/%s/publish" % prefix,
        publish_handler,
        methods=["POST"],
        status_code=201,
    )
    router.add_api_route(
        "/%s/{item_id}" % prefix,
        detail_handler,
        methods=["GET"],
    )
    router.add_api_route(
        "/%s/{item_id}/content" % prefix,
        content_handler,
        methods=["GET"],
    )
    router.add_api_route(
        "/%s/{item_id}/content" % prefix,
        save_content_handler,
        methods=["PUT"],
    )
    router.add_api_route(
        "/%s/{item_id}/revisions" % prefix,
        revisions_handler,
        methods=["GET"],
    )
    router.add_api_route(
        "/%s/{item_id}/revisions/{number}/restore" % prefix,
        restore_handler,
        methods=["POST"],
    )
    router.add_api_route(
        "/%s/{item_id}/download" % prefix,
        download_handler,
        methods=["GET"],
    )
    router.add_api_route(
        "/%s/{item_id}/thumbnail" % prefix,
        thumbnail_handler,
        methods=["GET"],
    )
