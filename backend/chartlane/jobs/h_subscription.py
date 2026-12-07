# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Render or export workbook subscriptions and queue them for mail delivery."""

import base64
from datetime import timedelta
import json
import re
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from chartlane.jobs import exports, queue, render
from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.models import JobRow, Task
from chartlane.server import access, config, models, security


_OWNER_ACCESS_ERROR = (
    "the subscription owner can no longer view this workbook"
)
_CUSTOM_VIEW_ERROR = (
    "the custom view no longer exists or is not visible to the "
    "subscription owner"
)
_SESSION_MINUTES = 10
_FORMATS = ("png", "pdf", "pptx", "csv", "xlsx")
_DATA_FORMATS = frozenset({"csv", "xlsx"})
_FORMAT_CAPABILITIES = {
    "png": "ExportImage",
    "pdf": "ExportImage",
    "pptx": "ExportImage",
    "csv": "ExportData",
    "xlsx": "ExportData",
}
_IMAGE_MIMETYPES = {
    "png": "image/png",
    "pdf": "application/pdf",
}


def _task_for_job(db: Session, job: JobRow) -> Task:
    payload = job.payload or {}
    task_id = (
        job.task_id
        if job.task_id is not None
        else payload.get("taskId")
    )
    if task_id is None:
        raise PermanentFailure("the subscription job has no task")

    task = db.get(Task, task_id)
    if task is None:
        raise PermanentFailure("the subscription task no longer exists")
    if task.kind != "subscription" or task.target_type != "workbook":
        raise PermanentFailure("the subscription task target is invalid")
    return task


def _current_content(db: Session, workbook: models.Workbook) -> Dict[str, Any]:
    revision = (
        db.query(models.WorkbookRevision)
        .filter(
            models.WorkbookRevision.workbook_id == workbook.id,
            models.WorkbookRevision.number == workbook.current_revision,
        )
        .one_or_none()
    )
    if revision is None or not isinstance(revision.content, dict):
        raise PermanentFailure("the workbook has no current content")
    return revision.content


def _view_kind(content: Dict[str, Any], view: str) -> Optional[str]:
    for section_name, kind in (
        ("sheets", "sheet"),
        ("dashboards", "dashboard"),
    ):
        section = content.get(section_name) or {}
        if isinstance(section, dict) and view in section:
            return kind
        if isinstance(section, list):
            for item in section:
                if item == view:
                    return kind
                if isinstance(item, dict) and item.get("name") == view:
                    return kind
    return None


def _contains_view(content: Dict[str, Any], view: str) -> bool:
    return _view_kind(content, view) is not None


def _site_principal(
    db: Session,
    user: models.User,
    site_id: int,
) -> Optional[Any]:
    # Server administrators are members of every site, including sites where
    # no explicit SiteUser row exists.
    if user.server_admin:
        return access.principal_for(db, user, site_id)

    membership = (
        db.query(models.SiteUser)
        .filter(
            models.SiteUser.site_id == site_id,
            models.SiteUser.user_id == user.id,
        )
        .one_or_none()
    )
    if membership is None:
        return None
    return access.principal_for(db, user, site_id)


def _owner_email(owner: models.User) -> str:
    email = (owner.email or "").strip()
    if email:
        return email

    # A freshly bootstrapped local administrator can have no explicit email
    # address. Preserve a deliverable owner recipient in that case; recipient
    # filtering for every other user remains unchanged.
    if owner.server_admin:
        username = (owner.username or "").strip()
        if re.fullmatch(r"[^@\s]+@[^@\s]+", username):
            return username
        if re.fullmatch(r"[A-Za-z0-9_.-]+", username):
            return "%s@localhost" % username
    return ""


def _custom_view_filters(
    db: Session,
    workbook: models.Workbook,
    owner: models.User,
    custom_view_id: Any,
) -> Optional[str]:
    """Return the saved quick-filter state for an accessible custom view."""
    if custom_view_id is None:
        return None
    if isinstance(custom_view_id, bool) or not isinstance(
        custom_view_id, int
    ):
        raise PermanentFailure(_CUSTOM_VIEW_ERROR)

    custom_view = db.get(models.CustomView, custom_view_id)
    if (
        custom_view is None
        or custom_view.workbook_id != workbook.id
        or (
            custom_view.owner_id != owner.id
            and not bool(custom_view.shared)
        )
    ):
        raise PermanentFailure(_CUSTOM_VIEW_ERROR)

    state = custom_view.state
    if not isinstance(state, dict):
        state = {}
    filter_list = state.get("filters", [])
    if not isinstance(filter_list, list):
        filter_list = []
    return json.dumps(filter_list, separators=(",", ":"))


def _export_caller(
    db: Session,
    owner: models.User,
    site_id: int,
    principal: Any,
) -> Any:
    """Build the caller context required by the shared export service."""
    site = db.get(models.Site, site_id)
    if site is None:
        raise PermanentFailure("the subscription site no longer exists")
    return SimpleNamespace(
        principal=principal,
        user=owner,
        site=site,
        db=db,
        anonymous=False,
        viewer=None,
        cur=None,
    )


def _recipients(
    db: Session,
    task: Task,
    workbook: models.Workbook,
    owner: models.User,
    user_ids: Any,
) -> Tuple[List[str], List[Any]]:
    if user_ids is None:
        user_ids = []
    if not isinstance(user_ids, list):
        raise PermanentFailure("subscription userIds must be a list")

    recipients: List[str] = []
    skipped: List[Any] = []
    seen = set()

    for candidate in [owner.id] + list(user_ids):
        is_owner = candidate == owner.id
        if not is_owner and (
            isinstance(candidate, bool) or not isinstance(candidate, int)
        ):
            skipped.append(candidate)
            continue
        if candidate in seen:
            continue
        seen.add(candidate)

        user = owner if is_owner else db.get(models.User, candidate)
        if user is None or not user.active:
            skipped.append(candidate)
            continue

        if not is_owner:
            principal = _site_principal(db, user, task.site_id)
            if principal is None:
                skipped.append(candidate)
                continue
            capabilities = access.capabilities(
                db, principal, "workbook", workbook
            )
            if "Read" not in capabilities:
                skipped.append(candidate)
                continue

        email = (
            _owner_email(owner)
            if is_owner
            else (user.email or "").strip()
        )
        if not email:
            skipped.append(candidate)
            continue
        if email not in recipients:
            recipients.append(email)

    return recipients, skipped


def _attachment_filename(workbook_name: str, view: str, fmt: str) -> str:
    filename = "%s - %s.%s" % (workbook_name, view, fmt)
    # Keep the name readable while preventing path traversal, header problems,
    # and characters that are unsafe in common attachment file systems.
    return re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", filename)


@register("subscription")
def handler(db: Session, job: JobRow) -> dict:
    """Export a subscribed workbook view and enqueue one mail message."""
    task = _task_for_job(db, job)
    params = task.params or {}
    if not isinstance(params, dict):
        raise PermanentFailure("the subscription parameters are invalid")

    view = params.get("view")
    fmt = params.get("format")
    if not isinstance(view, str) or not view:
        raise PermanentFailure("the subscription view is required")
    if fmt not in _FORMATS:
        raise PermanentFailure(
            "the subscription format must be png, pdf, pptx, csv, or xlsx"
        )

    workbook = db.get(models.Workbook, task.target_id)
    if workbook is None or workbook.site_id != task.site_id:
        raise PermanentFailure("the subscription workbook no longer exists")

    content = _current_content(db, workbook)
    view_kind = _view_kind(content, view)
    if view_kind is None:
        raise PermanentFailure(
            "the subscription view is not a sheet or dashboard of the workbook"
        )
    if fmt in _DATA_FORMATS and view_kind != "sheet":
        raise PermanentFailure(
            "CSV and XLSX subscriptions are only available for sheets"
        )

    owner = (
        db.get(models.User, task.owner_id)
        if task.owner_id is not None
        else None
    )
    if owner is None or not owner.active:
        raise PermanentFailure(_OWNER_ACCESS_ERROR)

    owner_principal = _site_principal(db, owner, task.site_id)
    owner_capabilities = (
        access.capabilities(db, owner_principal, "workbook", workbook)
        if owner_principal is not None
        else frozenset()
    )
    required_capabilities = {"Read", _FORMAT_CAPABILITIES[fmt]}
    if not required_capabilities.issubset(owner_capabilities):
        raise PermanentFailure(_OWNER_ACCESS_ERROR)

    filters = _custom_view_filters(
        db,
        workbook,
        owner,
        params.get("customViewId"),
    )

    recipients, skipped = _recipients(
        db,
        task,
        workbook,
        owner,
        params.get("userIds"),
    )
    if not recipients:
        raise PermanentFailure("the subscription has no mail recipients")

    if fmt in _IMAGE_MIMETYPES:
        token, auth_session = security.issue_session(
            db,
            owner,
            task.site_id,
            config.get_settings(),
            user_agent="chartlane-subscription",
        )
        db.commit()   # the headless browser signs in with this token in ANOTHER connection: it must be visible
        try:
            # The database expiry limits the session even if a worker is lost
            # before revocation. The token is usable only for this render run.
            short_expiry = models.utcnow() + timedelta(
                minutes=_SESSION_MINUTES
            )
            if (
                auth_session.expires_at is None
                or auth_session.expires_at > short_expiry
            ):
                auth_session.expires_at = short_expiry
                db.flush()

            if filters is None:
                attachment_bytes = render.render_view(
                    workbook.id, view, fmt, token
                )
            else:
                attachment_bytes = render.render_view(
                    workbook.id, view, fmt, token, filters=filters
                )
        finally:
            security.revoke_session(db, auth_session.id)
            db.commit()

        filename = _attachment_filename(workbook.name, view, fmt)
        mimetype = _IMAGE_MIMETYPES[fmt]
    else:
        # PowerPoint shares the export service's rendering and session
        # management. Data exports execute the sheet directly and need neither
        # a browser nor a render session.
        caller = _export_caller(
            db, owner, task.site_id, owner_principal
        )
        filename, mimetype, attachment_bytes = exports.export_bytes(
            db, caller, workbook.id, view, fmt
        )

    default_subject = "%s - %s" % (workbook.name, view)
    subject = params.get("subject") or default_subject
    message = params.get("message")
    if message is None:
        message = "ChartLane subscription for %s." % default_subject
    elif not isinstance(message, str):
        message = str(message)

    payload = {
        "to": recipients,
        "subject": subject,
        "text": message,
        "attachments": [
            {
                "filename": filename,
                "contentB64": base64.b64encode(
                    attachment_bytes
                ).decode("ascii"),
                "mimetype": mimetype,
            }
        ],
    }
    # The subscription has already been claimed, so its mail is immediately
    # eligible. Reusing its run time also keeps the job on the worker's clock.
    queue.enqueue(
        db,
        "mail",
        payload=payload,
        site_id=task.site_id,
        run_at=job.run_at,
    )

    return {
        "sent": len(recipients),
        "skipped": skipped,
        "bytes": len(attachment_bytes),
    }
