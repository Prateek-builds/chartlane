# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Status and download routes for exports rendered by workers."""
from typing import Any, Dict, Optional, Tuple

from fastapi import Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.jobs import export_offload
from chartlane.jobs.models import ExportResult, JobRow
from chartlane.server import capabilities, models
from chartlane.server.errors import Conflict, NotFound

router = make_router()


def _is_site_admin(db: Session, cur: Current) -> bool:
    """Return whether the caller has an administrator role on this site."""
    for attribute in ("role", "site_role"):
        role = getattr(cur.principal, attribute, None)
        if role is not None and capabilities.is_admin(role):
            return True

    membership = (
        db.query(models.SiteUser)
        .filter(
            models.SiteUser.site_id == cur.site.id,
            models.SiteUser.user_id == cur.user.id,
        )
        .one_or_none()
    )
    return membership is not None and capabilities.is_admin(
        membership.site_role
    )


def _payload_owner_id(job: JobRow) -> Optional[int]:
    payload = job.payload if isinstance(job.payload, dict) else {}
    value = payload.get("userId")
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _visible_export(
    db: Session,
    cur: Current,
    job_id: int,
) -> Tuple[JobRow, Optional[ExportResult]]:
    """Load an export without revealing jobs outside the caller's scope."""
    job = (
        db.query(JobRow)
        .filter(
            JobRow.id == job_id,
            JobRow.kind == "export",
            JobRow.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if job is None:
        raise NotFound("Export not found")

    result = (
        db.query(ExportResult)
        .filter(ExportResult.job_id == job.id)
        .one_or_none()
    )
    owner_id = (
        result.user_id
        if result is not None
        else _payload_owner_id(job)
    )
    if owner_id != cur.user.id and not _is_site_admin(db, cur):
        # Use the same response as an unknown job to avoid disclosing another
        # user's exports or allowing job identifiers to be enumerated.
        raise NotFound("Export not found")

    return job, result


@router.get("/exports/{job_id}")
def get_export_job(
    job_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
) -> Dict[str, Any]:
    """Return the public status of one of the caller's visible exports."""
    job, result = _visible_export(db, cur, job_id)
    return export_offload.status_dict(job, result)


@router.get("/exports/{job_id}/download")
def download_export_job(
    job_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(current),
) -> Response:
    """Download the stored bytes of a successfully completed export."""
    job, result = _visible_export(db, cur, job_id)
    if job.status != "succeeded":
        raise Conflict("Export is not ready for download")
    if result is None:
        raise NotFound("The export result is no longer available")

    return Response(
        content=result.content,
        media_type=result.mimetype,
        headers={
            "Content-Disposition": (
                'attachment; filename="%s"' % result.filename
            ),
        },
    )
