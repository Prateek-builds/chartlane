# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Share a view with other site users by email (Share > Invite people)."""
import os
from typing import Any, Dict, List

from sqlalchemy import func
from sqlalchemy.orm import Session

from chartlane.jobs import queue
from chartlane.server import access, models as m
from chartlane.server.content_common import KINDS, load_item
from chartlane.server.errors import BadInput

MAX_RECIPIENTS = 50
MAX_MESSAGE = 1000


def public_base_url(request_base_url: str) -> str:
    """The ChartLane web URL used in invitation links: CHARTLANE_PUBLIC_URL, else the render base URL, else the request's."""
    base = os.environ.get("CHARTLANE_PUBLIC_URL") or os.environ.get("CHARTLANE_RENDER_BASE_URL") or request_base_url
    return base.rstrip("/")


def _find_user(db: Session, site_id: int, who: str):
    key = who.strip().lower()
    return (
        db.query(m.User)
        .join(m.SiteUser, m.SiteUser.user_id == m.User.id)
        .filter(
            m.SiteUser.site_id == site_id,
            m.User.active.is_(True),
            (func.lower(m.User.username) == key) | (func.lower(m.User.email) == key),
        )
        .first()
    )


def share_view(db: Session, cur: Any, workbook_id: int, view: str, recipients: List[str], message: str, base_url: str) -> Dict[str, Any]:
    """Mail a link to each recipient who can read the workbook; report what happened to every one."""
    workbook = load_item(db, cur, KINDS["workbook"], workbook_id, need="ShareView")
    names = [r.strip() for r in recipients if isinstance(r, str) and r.strip()]
    if not names:
        raise BadInput("recipients are required")
    if len(names) > MAX_RECIPIENTS:
        raise BadInput("at most %d recipients" % MAX_RECIPIENTS)
    if not isinstance(view, str) or not view:
        raise BadInput("view is required")
    note = (message or "").strip()[:MAX_MESSAGE]

    link = "%s/server#/workbooks/%d/v/%s" % (base_url, workbook.id, _quote(view))
    sender = cur.user.display_name or cur.user.username
    results = []
    for who in dict.fromkeys(names):
        user = _find_user(db, cur.site.id, who)
        if user is None:
            results.append({"recipient": who, "status": "unknown"})
            continue
        principal = access.principal_for(db, user, cur.site.id)
        if principal is None or not access.can(db, principal, "workbook", workbook, "Read"):
            results.append({"recipient": who, "status": "no_access"})
            continue
        if not user.email:
            results.append({"recipient": who, "status": "no_email"})
            continue
        text = "%s shared a view with you on ChartLane.\n\nWorkbook: %s\nView: %s\n" % (sender, workbook.name, view)
        if note:
            text += "\n%s\n" % note
        text += "\nOpen it: %s\n" % link
        queue.enqueue(
            db,
            "mail",
            {"to": [user.email], "subject": "[ChartLane] %s shared %s with you" % (sender, workbook.name), "text": text},
            site_id=cur.site.id,
        )
        results.append({"recipient": who, "status": "sent"})
    return {"sent": sum(1 for r in results if r["status"] == "sent"), "results": results}


def _quote(value: str) -> str:
    from urllib.parse import quote

    return quote(value, safe="")
