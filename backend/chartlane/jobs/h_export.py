# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Render workbook exports on a worker and store their downloadable bytes."""

from types import SimpleNamespace
from typing import Any, Dict

from sqlalchemy.orm import Session

from chartlane.jobs import exports
from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.models import ExportResult, JobRow
from chartlane.server import access, models


def _payload_id(value: Any, name: str) -> int:
    """Return a positive integer identifier from a job payload."""
    if isinstance(value, bool) or value is None:
        raise PermanentFailure("the export payload has an invalid %s" % name)
    try:
        identifier = int(value)
    except (TypeError, ValueError) as exc:
        raise PermanentFailure(
            "the export payload has an invalid %s" % name
        ) from exc
    if identifier <= 0:
        raise PermanentFailure("the export payload has an invalid %s" % name)
    return identifier


def _export_caller(
    db: Session,
    user: models.User,
    site: models.Site,
) -> Any:
    """Build the caller context used by the shared export service."""
    principal = access.principal_for(db, user, site.id)
    return SimpleNamespace(
        principal=principal,
        user=user,
        site=site,
        db=db,
        anonymous=False,
        viewer=None,
        cur=None,
    )


@register("export")
def handler(db: Session, job: JobRow) -> Dict[str, Any]:
    """Export a view as the requesting user and persist the resulting file."""
    payload = job.payload if isinstance(job.payload, dict) else {}

    workbook_id = _payload_id(payload.get("workbookId"), "workbookId")
    user_id = _payload_id(payload.get("userId"), "userId")
    site_id = _payload_id(
        payload.get("siteId", job.site_id),
        "siteId",
    )

    view = payload.get("view")
    if not isinstance(view, str) or not view:
        raise PermanentFailure("the export payload has an invalid view")
    fmt = payload.get("format")
    if not isinstance(fmt, str) or not fmt:
        raise PermanentFailure("the export payload has an invalid format")

    user = db.get(models.User, user_id)
    if user is None or not user.active:
        raise PermanentFailure("the export user is no longer available")
    site = db.get(models.Site, site_id)
    if site is None:
        raise PermanentFailure("the export site no longer exists")

    cur = _export_caller(db, user, site)
    try:
        filename, mimetype, content = exports.export_view(
            db,
            cur,
            workbook_id,
            view,
            fmt,
        )
    except exports.RenderUnavailable as exc:
        # A worker is expected to have rendering support. If it does not,
        # retrying the same job cannot make any progress.
        raise PermanentFailure(str(exc)) from exc

    # BadGateway from export_view deliberately propagates: it represents a
    # renderer failure whose original message must become the job error.
    stored = ExportResult(
        job_id=job.id,
        site_id=site.id,
        user_id=user.id,
        filename=filename,
        mimetype=mimetype,
        content=content,
    )
    db.add(stored)
    db.commit()

    # The potentially large response body lives only in export_results.
    return {
        "filename": filename,
        "mimetype": mimetype,
        "bytes": len(content),
    }


__all__ = ["handler"]
