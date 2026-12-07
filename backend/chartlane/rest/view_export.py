# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST endpoints for exporting workbook views.

The ``resolution`` and ``maxAge`` query parameters, and all ``vf_*`` view
filter parameters, are accepted for API compatibility and intentionally
ignored. Exports always use the workbook's current definition.
"""
from typing import Optional, Set, Tuple
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.jobs import exports, render
from chartlane.server import access
from chartlane.server.models import Workbook, WorkbookView

from .common import RestError, error_body, rest_current, site_guard
from .errors import not_found, translate


router = APIRouter()

_HANDLED_ERROR_KEY = "chartlane.handled_server_error"


def _readable_workbook_ids(db: Session, cur: Current) -> Set[int]:
    """Return workbook ids visible to the caller through the access service."""
    try:
        ids = access.readable_ids(db, cur.principal, "workbooks")
    except ValueError:
        ids = access.readable_ids(db, cur.principal, "workbook")
    return {int(item_id) for item_id in ids}


def _resolve_view(
    db: Session,
    cur: Current,
    raw_view_id: str,
) -> Tuple[int, str]:
    """Resolve a readable WorkbookView id without revealing hidden views."""
    try:
        view_id = int(raw_view_id)
    except (TypeError, ValueError):
        raise not_found("view", raw_view_id) from None
    if view_id < 1:
        raise not_found("view", raw_view_id)

    readable = _readable_workbook_ids(db, cur)
    if not readable:
        raise not_found("view", raw_view_id)

    view = (
        db.query(WorkbookView)
        .filter(
            WorkbookView.id == view_id,
            WorkbookView.workbook_id.in_(sorted(readable)),
        )
        .one_or_none()
    )
    if view is None:
        raise not_found("view", raw_view_id)

    workbook = (
        db.query(Workbook)
        .filter(
            Workbook.id == view.workbook_id,
            Workbook.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if workbook is None:
        raise not_found("view", raw_view_id)

    return int(view.workbook_id), view.name


def _content_disposition(disposition: str, filename: str) -> str:
    """Build a header-safe disposition while retaining Unicode filenames."""
    filename = str(filename)
    ascii_filename = "".join(
        char
        if 32 <= ord(char) <= 126 and char not in ('"', "\\")
        else "_"
        for char in filename
    ).strip()
    if not ascii_filename:
        ascii_filename = "download"

    value = '%s; filename="%s"' % (disposition, ascii_filename)
    if filename != ascii_filename:
        value += "; filename*=UTF-8''%s" % quote(filename, safe="")
    return value


def _busy_response(request: Request, exc: exports.Busy) -> JSONResponse:
    """Return the busy envelope with the marker used for DB rollback."""
    request.scope[_HANDLED_ERROR_KEY] = True
    return JSONResponse(
        status_code=503,
        content=error_body(
            503,
            "503000",
            "Service Unavailable",
            exc.detail,
        ),
        headers={"Retry-After": "5"},
    )


def _export(
    request: Request,
    db: Session,
    cur: Current,
    view_id: str,
    fmt: str,
    disposition: str,
) -> Response:
    workbook_id, view_name = _resolve_view(db, cur, view_id)

    with translate("view"):
        try:
            filename, mimetype, payload = exports.export_view(
                db,
                cur,
                workbook_id,
                view_name,
                fmt,
            )
        except (exports.RenderUnavailable, render.RenderUnavailable) as exc:
            if fmt in ("png", "pdf"):
                from chartlane.api import server_exports

                return server_exports._offloaded_export(
                    db,
                    cur,
                    workbook_id,
                    view_name,
                    fmt,
                )
            raise RestError(
                503,
                "503000",
                "Service Unavailable",
                str(exc),
            ) from exc
        except exports.BadGateway as exc:
            raise RestError(
                502,
                "502000",
                "Bad Gateway",
                exc.detail,
            ) from exc
        except exports.Busy as exc:
            return _busy_response(request, exc)

    return Response(
        content=payload,
        media_type=mimetype,
        headers={
            "Content-Disposition": _content_disposition(
                disposition,
                filename,
            )
        },
    )


@router.get("/sites/{site_id}/views/{view_id}/image")
def export_view_image(
    site_id: str,
    view_id: str,
    request: Request,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
    resolution: Optional[str] = Query(None),
    max_age: Optional[str] = Query(None, alias="maxAge"),
) -> Response:
    """Export a view as a PNG image."""
    site_guard(cur, site_id)
    _ = (resolution, max_age)
    return _export(request, db, cur, view_id, "png", "inline")


@router.get("/sites/{site_id}/views/{view_id}/pdf")
def export_view_pdf(
    site_id: str,
    view_id: str,
    request: Request,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
    resolution: Optional[str] = Query(None),
    max_age: Optional[str] = Query(None, alias="maxAge"),
) -> Response:
    """Export a view as a PDF document."""
    site_guard(cur, site_id)
    _ = (resolution, max_age)
    return _export(request, db, cur, view_id, "pdf", "inline")


@router.get("/sites/{site_id}/views/{view_id}/data")
def export_view_data(
    site_id: str,
    view_id: str,
    request: Request,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
    resolution: Optional[str] = Query(None),
    max_age: Optional[str] = Query(None, alias="maxAge"),
) -> Response:
    """Download a sheet's underlying data as CSV."""
    site_guard(cur, site_id)
    _ = (resolution, max_age)
    return _export(request, db, cur, view_id, "csv", "attachment")


@router.get("/sites/{site_id}/views/{view_id}/crosstab/excel")
def export_view_crosstab_excel(
    site_id: str,
    view_id: str,
    request: Request,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
    resolution: Optional[str] = Query(None),
    max_age: Optional[str] = Query(None, alias="maxAge"),
) -> Response:
    """Download a sheet's crosstab as an Excel workbook."""
    site_guard(cur, site_id)
    _ = (resolution, max_age)
    return _export(request, db, cur, view_id, "xlsx", "attachment")
