# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Render and store workbook thumbnails."""

from datetime import timedelta
from typing import Any, Dict

from sqlalchemy.orm import Session

from chartlane.jobs import render
from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.models import JobRow, Thumbnail
from chartlane.server import config, models, security


_SESSION_MINUTES = 10
_THUMBNAIL_SCALE = 0.4


def _payload(job: JobRow) -> Dict[str, Any]:
    payload = job.payload or {}
    if not isinstance(payload, dict):
        raise PermanentFailure("the thumbnail job payload is invalid")

    workbook_id = payload.get("workbookId")
    revision = payload.get("revision")
    if (
        isinstance(workbook_id, bool)
        or not isinstance(workbook_id, int)
        or workbook_id < 1
        or isinstance(revision, bool)
        or not isinstance(revision, int)
        or revision < 1
    ):
        raise PermanentFailure("the thumbnail job payload is invalid")
    return payload


def _first_view(db: Session, workbook_id: int) -> str:
    views = (
        db.query(models.WorkbookView)
        .filter(models.WorkbookView.workbook_id == workbook_id)
        .order_by(models.WorkbookView.position.asc(), models.WorkbookView.id.asc())
        .all()
    )

    # A dashboard is the face of the workbook, so prefer the first dashboard
    # even when a sheet has an earlier display position. Within each kind,
    # display order is preserved; without a dashboard, use the first sheet.
    for view in views:
        if (view.kind or "").lower() == "dashboard":
            return view.name
    for view in views:
        if (view.kind or "").lower() == "sheet":
            return view.name

    raise PermanentFailure("the workbook has no views to render")


@register("thumbnail")
def handler(db: Session, job: JobRow) -> dict:
    """Render the workbook's preferred view and upsert its PNG thumbnail."""
    payload = _payload(job)
    workbook_id = payload["workbookId"]
    revision = payload["revision"]

    workbook = db.get(models.Workbook, workbook_id)
    if workbook is None:
        raise PermanentFailure("the thumbnail workbook no longer exists")

    # A newer publish supersedes this job. In particular, do not replace a
    # newer thumbnail with an image rendered for an obsolete revision.
    if workbook.current_revision != revision:
        return {"skipped": True}

    owner = db.get(models.User, workbook.owner_id)
    if owner is None:
        raise PermanentFailure("the workbook owner no longer exists")

    view = _first_view(db, workbook.id)
    site_id = workbook.site_id

    token, auth_session = security.issue_session(
        db,
        owner,
        site_id,
        config.get_settings(),
        user_agent="chartlane-thumbnail",
    )
    # Chromium authenticates through another database connection, so the
    # session must be committed before the renderer receives the token.
    db.commit()
    try:
        short_expiry = models.utcnow() + timedelta(minutes=_SESSION_MINUTES)
        if (
            auth_session.expires_at is None
            or auth_session.expires_at > short_expiry
        ):
            auth_session.expires_at = short_expiry
            db.flush()

        png = render.render_view(
            workbook_id,
            view,
            "png",
            token,
            scale=_THUMBNAIL_SCALE,
        )
    finally:
        security.revoke_session(db, auth_session.id)
        db.commit()

    thumbnail = (
        db.query(Thumbnail)
        .filter(Thumbnail.workbook_id == workbook_id)
        .one_or_none()
    )
    if thumbnail is None:
        thumbnail = Thumbnail(
            workbook_id=workbook_id,
            revision=revision,
            png=png,
        )
        db.add(thumbnail)
    else:
        thumbnail.revision = revision
        thumbnail.png = png

    db.flush()
    return {"revision": revision, "bytes": len(png)}
