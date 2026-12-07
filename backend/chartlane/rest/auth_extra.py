# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST site switching, current-session, and site-listing endpoints."""
from typing import Any, Dict, List, Mapping, Optional

from fastapi import APIRouter, Body, Depends, Request, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import access, models, security
from chartlane.server.config import get_settings

from .common import iso, paged, parse_paging, rest_current
from .errors import invalid_attribute, missing_attribute, not_found, translate


router = APIRouter()


def _site_payload(site: models.Site) -> Dict[str, Any]:
    return {
        "id": str(site.id),
        "name": site.name,
        "contentUrl": site.content_url,
        "state": site.state,
    }


def _switch_content_url(body: Any) -> str:
    if not isinstance(body, Mapping) or "site" not in body or body["site"] is None:
        raise missing_attribute("site")

    section = body["site"]
    if not isinstance(section, Mapping):
        raise invalid_attribute("site")
    if "contentUrl" not in section or section["contentUrl"] is None:
        raise missing_attribute("contentUrl")

    content_url = section["contentUrl"]
    if not isinstance(content_url, str):
        raise invalid_attribute("contentUrl")
    return "default" if content_url == "" else content_url


def _sites_with_roles(db: Session, cur: Current) -> List[models.Site]:
    """Return sites available to the user, ordered consistently by id."""
    if bool(cur.user.server_admin):
        return db.query(models.Site).order_by(models.Site.id).all()

    return (
        db.query(models.Site)
        .join(models.SiteUser, models.SiteUser.site_id == models.Site.id)
        .filter(
            models.SiteUser.user_id == cur.user.id,
            models.SiteUser.site_role != "Unlicensed",
        )
        .order_by(models.Site.id)
        .all()
    )


@router.post("/auth/switchSite")
def switch_site(
    request: Request,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Revoke the current session and issue a token for another licensed site."""
    content_url = _switch_content_url(body)
    site = (
        db.query(models.Site)
        .filter(models.Site.content_url == content_url)
        .one_or_none()
    )
    if site is None:
        raise not_found("site", content_url)

    with translate("site"):
        principal = access.principal_for(db, cur.user, site.id)
    if principal is None:
        # Do not reveal whether the site exists when the user has no role there.
        raise not_found("site", content_url)

    with translate("site"):
        security.revoke_session(db, cur.session.id)
        token, _ = security.issue_session(
            db,
            cur.user,
            site.id,
            get_settings(),
            user_agent=request.headers.get("user-agent", ""),
        )

    payload = {
        "credentials": {
            "site": {
                "id": str(site.id),
                "contentUrl": site.content_url,
            },
            "user": {"id": str(cur.user.id)},
            "token": token,
        }
    }
    db.commit()
    return payload


@router.get("/sessions/current")
def get_current_session(
    cur: Current = Depends(rest_current),
) -> dict:
    """Describe the session authenticated by the request token."""
    return {
        "session": {
            "id": str(cur.session.id),
            "site": {
                "id": str(cur.site.id),
                "contentUrl": cur.site.content_url,
            },
            "user": {
                "id": str(cur.user.id),
                "name": cur.user.username,
            },
            "expiresAt": iso(cur.session.expires_at),
        }
    }


@router.delete("/sessions/current", status_code=204)
def delete_current_session(
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Revoke the current session, equivalent to signing out."""
    with translate("session"):
        security.revoke_session(db, cur.session.id)
    db.commit()
    return Response(status_code=204)


@router.get("/sites")
def list_sites(
    pageSize: Optional[str] = None,
    pageNumber: Optional[str] = None,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """List sites on which the authenticated user has a usable role."""
    size, number = parse_paging(pageSize, pageNumber)
    sites = _sites_with_roles(db, cur)
    total = len(sites)
    start = (number - 1) * size
    page_rows = [_site_payload(site) for site in sites[start:start + size]]
    return paged("sites", "site", page_rows, total, size, number)


@router.get("/sites/{site_id}")
def get_site(
    site_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Return the token's current site; all other site identifiers are hidden."""
    try:
        matches = int(site_id) == int(cur.site.id)
    except (TypeError, ValueError, AttributeError):
        matches = False

    if not matches:
        raise not_found("site", site_id)

    site = db.get(models.Site, cur.site.id)
    if site is None:
        raise not_found("site", site_id)
    return {"site": _site_payload(site)}
