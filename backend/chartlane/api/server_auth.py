# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Sign-in, session, and identity routes for ChartLane Server."""
from typing import Any, Dict, Optional, Tuple

from fastapi import Depends, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_deps import (
    Current,
    current as current_dependency,
    get_db,
    make_router,
)
from chartlane.server import (
    profile,
    access,
    auth_providers,
    capabilities,
    models,
    provisioning,
    security,
)
from chartlane.server.config import ServerSettings, get_settings
from chartlane.server.errors import Forbidden, NotFound, Unauthorized

router = make_router()

_INVALID_CREDENTIALS = "Invalid username or password"
_NOT_LICENSED = "Not licensed for this site"


class SignInBody(BaseModel):
    username: str
    password: str
    site: Optional[str] = None


class SwitchSiteBody(BaseModel):
    site: str


def _site_payload(site: models.Site) -> Dict[str, Any]:
    return {
        "id": site.id,
        "name": site.name,
        "contentUrl": site.content_url,
    }


def set_session_cookie(
    response: Response,
    token: str,
    settings: ServerSettings,
) -> None:
    response.set_cookie(
        security.COOKIE_NAME,
        token,
        max_age=settings.session_hours * 3600,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


_set_session_cookie = set_session_cookie


def open_session(
    db: Session,
    request: Request,
    user: models.User,
    site: models.Site,
    settings: ServerSettings,
) -> Tuple[Current, str]:
    if not bool(user.active):
        raise Unauthorized(_INVALID_CREDENTIALS)

    principal = access.principal_for(db, user, site.id)
    if principal is None:
        raise Forbidden(_NOT_LICENSED)

    token, auth_session = security.issue_session(
        db,
        user,
        site.id,
        settings,
        user_agent=request.headers.get("user-agent", ""),
    )
    signed_in = Current(
        user=user,
        site=site,
        principal=principal,
        session=auth_session,
    )
    return signed_in, token


def _request_token(request: Request) -> Optional[str]:
    token = request.cookies.get(security.COOKIE_NAME)
    authorization = request.headers.get("Authorization", "")
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() == "bearer":
        token = value.strip()
    return token


def me_payload(db: Session, current: Current) -> Dict[str, Any]:
    """Build the identity response shared by the server API routers."""
    group_rows = (
        db.query(models.Group.name)
        .join(models.GroupUser, models.GroupUser.group_id == models.Group.id)
        .filter(
            models.GroupUser.user_id == current.user.id,
            models.Group.site_id == current.site.id,
        )
        .all()
    )
    group_names = {name for (name,) in group_rows}
    group_names.add(access.ALL_USERS)

    if bool(current.user.server_admin):
        sites = db.query(models.Site).order_by(models.Site.id).all()
    else:
        sites = (
            db.query(models.Site)
            .join(models.SiteUser, models.SiteUser.site_id == models.Site.id)
            .filter(
                models.SiteUser.user_id == current.user.id,
                models.SiteUser.site_role != "Unlicensed",
            )
            .order_by(models.Site.id)
            .all()
        )

    site_role = current.principal.site_role
    return {
        "user": {
            "id": current.user.id,
            "username": current.user.username,
            "displayName": current.user.display_name,
            "email": current.user.email,
            "serverAdmin": bool(current.user.server_admin),
            "preferences": profile.preferences_of(current.user),
        },
        "site": _site_payload(current.site),
        "siteRole": site_role,
        "groups": sorted(group_names),
        "sites": [_site_payload(site) for site in sites],
        "canPublish": capabilities.can_publish(site_role),
        "isAdmin": capabilities.is_admin(site_role),
    }


@router.post("/auth/signin")
def signin(
    body: SignInBody,
    request: Request,
    db: Session = Depends(get_db),
):
    settings = get_settings()
    username = body.username.strip()
    content_url = body.site if body.site is not None else "default"

    site = (
        db.query(models.Site)
        .filter(models.Site.content_url == content_url)
        .one_or_none()
    )
    if site is None:
        raise Unauthorized(_INVALID_CREDENTIALS)

    user = None
    for provider in auth_providers.build_providers(settings):
        identity = provider.authenticate(username, body.password)
        if identity is not None:
            user = provisioning.sync_identity(db, identity, site.id, settings)
            break

    if user is None and "local" in settings.auth_providers:
        user = security.authenticate_local(db, username, body.password)

    if user is None:
        # Preserve consecutive-failure and lockout updates flushed by local
        # authentication before the error handling rolls back this request.
        db.commit()
        raise Unauthorized(_INVALID_CREDENTIALS)

    signed_in, token = open_session(db, request, user, site, settings)
    payload = me_payload(db, signed_in)
    db.commit()

    response = JSONResponse(content=payload)
    set_session_cookie(response, token, settings)
    return response


@router.post("/auth/signout")
def signout(
    request: Request,
    db: Session = Depends(get_db),
):
    token = _request_token(request)
    if token:
        verified = security.verify_token(db, token, get_settings())
        if verified is not None:
            _, _, auth_session = verified
            security.revoke_session(db, auth_session.id)

    db.commit()
    response = JSONResponse(content={"ok": True})
    response.delete_cookie(security.COOKIE_NAME, path="/")
    return response


@router.get("/auth/me")
def me(
    db: Session = Depends(get_db),
    current: Current = Depends(current_dependency),
):
    return me_payload(db, current)


@router.post("/auth/switch-site")
def switch_site(
    body: SwitchSiteBody,
    request: Request,
    db: Session = Depends(get_db),
    current: Current = Depends(current_dependency),
):
    settings = get_settings()
    site = (
        db.query(models.Site)
        .filter(models.Site.content_url == body.site)
        .one_or_none()
    )
    if site is None:
        raise NotFound("Site not found")

    principal = access.principal_for(db, current.user, site.id)
    if principal is None:
        raise NotFound("Site not found")

    security.revoke_session(db, current.session.id)
    token, auth_session = security.issue_session(
        db,
        current.user,
        site.id,
        settings,
        user_agent=request.headers.get("user-agent", ""),
    )
    switched = Current(
        user=current.user,
        site=site,
        principal=principal,
        session=auth_session,
    )
    payload = me_payload(db, switched)
    db.commit()

    response = JSONResponse(content=payload)
    _set_session_cookie(response, token, settings)
    return response


@router.get("/auth/providers")
def providers():
    settings = get_settings()
    result = [
        {"id": provider.name}
        for provider in auth_providers.build_providers(settings)
    ]
    if "local" in settings.auth_providers:
        result.append({"id": "local"})
    return result
