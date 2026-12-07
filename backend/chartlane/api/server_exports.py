# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""API routes for exporting workbook views."""
from typing import Any, Optional

from fastapi import Depends, Query, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.jobs import export_offload, exports, render
from chartlane.jobs.models import ExportResult
from chartlane.server import security
from chartlane.server.errors import BadInput

router = make_router()


class _ExportSecurityAdapter:
    """Adapt issued ORM sessions to the id-based revocation API.

    The export service passes the AuthSession returned by issue_session
    directly to revoke_session. Keep that adaptation on the exporter's
    security reference without changing behavior for unrelated callers.
    """

    @staticmethod
    def issue_session(*args: Any, **kwargs: Any) -> Any:
        return security.issue_session(*args, **kwargs)

    @staticmethod
    def revoke_session(db: Session, auth_session: Any) -> Any:
        session_id = getattr(auth_session, "id", auth_session)
        return security.revoke_session(db, session_id)


exports.security = _ExportSecurityAdapter()


def _offloaded_export(
    db: Session,
    cur: Current,
    workbook_id: int,
    view: str,
    fmt: str,
) -> Response:
    """Render an export on a worker and wait for its downloadable result."""
    queued = export_offload.enqueue_export(
        db,
        cur,
        workbook_id,
        view,
        fmt,
    )
    job = export_offload.wait_for_job(db, queued.id)

    if job.status == "succeeded":
        stored = (
            db.query(ExportResult)
            .filter(ExportResult.job_id == job.id)
            .one_or_none()
        )
        if stored is None:
            raise exports.BadGateway(
                "The export finished but its stored result is unavailable"
            )
        return Response(
            content=stored.content,
            media_type=stored.mimetype,
            headers={
                "Content-Disposition": (
                    'attachment; filename="%s"' % stored.filename
                ),
            },
        )

    if job.status in {"queued", "running"}:
        return JSONResponse(
            status_code=202,
            content={
                "jobId": job.id,
                "status": job.status,
                "statusUrl": "/api/server/exports/%d" % job.id,
                "downloadUrl": (
                    "/api/server/exports/%d/download" % job.id
                ),
            },
        )

    raise exports.BadGateway(job.error or "The export job failed")


@router.get("/workbooks/{workbook_id}/views/{view}/export")
def export_workbook_view(
    workbook_id: int,
    view: str,
    fmt: Optional[str] = Query(default=None, alias="format"),
    filters: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
) -> Response:
    """Export a sheet or dashboard in the requested format."""
    if fmt is None:
        raise BadInput("format is required")

    try:
        if filters:
            exported = exports.export_view(
                db, cur, workbook_id, view, fmt, filters=filters
            )
        else:
            exported = exports.export_view(db, cur, workbook_id, view, fmt)
    except render.RenderUnavailable as exc:
        # The export service normally exposes exports.RenderUnavailable. Keep
        # compatibility with callers whose exporter lets the renderer's own
        # exception escape, while offloading it for an actual API request.
        if db is None or cur is None:
            raise exports.RenderUnavailable(
                "Exports run on the worker because this API host cannot "
                "render: %s" % exc
            ) from exc
        return _offloaded_export(db, cur, workbook_id, view, fmt)
    except exports.RenderUnavailable as exc:
        if db is None or cur is None:
            raise exports.RenderUnavailable(
                "Exports run on the worker because this API host cannot "
                "render: %s" % exc
            ) from exc
        return _offloaded_export(db, cur, workbook_id, view, fmt)
    except render.RenderError as exc:
        raise exports.BadGateway(str(exc)) from exc

    filename, mimetype, content = exported[:3]

    # ExportResult keeps the historical three-tuple interface and carries
    # optional headers separately. Also accept a four-tuple for compatibility
    # with exporters that return headers as a fourth item.
    extra_headers = getattr(exported, "headers", None)
    if extra_headers is None and len(exported) > 3:
        extra_headers = exported[3]

    response_headers = {
        "Content-Disposition": 'attachment; filename="%s"' % filename,
    }
    if extra_headers:
        response_headers.update(extra_headers)

    return Response(
        content=content,
        media_type=mimetype,
        headers=response_headers,
    )
