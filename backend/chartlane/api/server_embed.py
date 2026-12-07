# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Public and administrative routes for embedded ChartLane views."""

from typing import Any, Dict, List, Optional

from fastapi import Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_auth import me_payload, open_session
from chartlane.api.server_deps import Current, current, get_db, make_router
from chartlane.server import capabilities, models, security
from chartlane.server.config import ServerSettings, get_settings
from chartlane.server.embed import store
from chartlane.server.embed.jwt_auth import EmbedAuthError, verify_token
from chartlane.server.errors import Conflict, Forbidden, NotFound


router = make_router()

_INVALID_EMBEDDING_TOKEN = "Invalid embedding token"


class EmbedJwtBody(BaseModel):
    token: str
    origin: Optional[str] = None


class CreateConnectedAppBody(BaseModel):
    name: str
    allowedDomains: List[str]


class UpdateConnectedAppBody(BaseModel):
    name: Optional[str] = None
    allowedDomains: Optional[List[str]] = None
    enabled: Optional[bool] = None


class EmbedDomainsBody(BaseModel):
    allowedDomains: List[str]


def _require_site_admin(cur: Current) -> None:
    if not capabilities.is_admin(cur.principal.site_role):
        raise Forbidden("Site administrator required")


def _validated_name(name: str) -> str:
    cleaned = name.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Name must not be empty")
    if len(cleaned) > 200:
        raise HTTPException(
            status_code=400,
            detail="Name must not exceed 200 characters",
        )
    return cleaned


def _ensure_unique_name(
    db: Session,
    site_id: int,
    name: str,
    exclude_id: Optional[str] = None,
) -> None:
    for existing in store.list_apps(db, site_id):
        if existing.id != exclude_id and existing.name == name:
            raise Conflict("Connected app name already exists")


def _get_app_or_404(db: Session, site_id: int, app_id: str):
    app = store.get_app(db, site_id, app_id)
    if app is None:
        raise NotFound("Connected app not found")
    return app


def _app_payload(app: store.ConnectedApp) -> Dict[str, Any]:
    return {
        "id": app.id,
        "name": app.name,
        "allowedDomains": list(app.allowed_domains or []),
        "scopes": list(app.scopes or []),
        "enabled": bool(app.enabled),
        "createdAt": (
            app.created_at.isoformat() if app.created_at is not None else None
        ),
        "lastUsedAt": (
            app.last_used_at.isoformat()
            if app.last_used_at is not None
            else None
        ),
    }


def _bad_origin(exc: ValueError) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


def _set_embed_session_cookie(
    response: Response,
    token: str,
    settings: ServerSettings,
) -> None:
    """Set a third-party-compatible session cookie for an embedded frame."""
    response.set_cookie(
        security.COOKIE_NAME,
        token,
        max_age=settings.session_hours * 3600,
        path="/",
        secure=True,
        httponly=True,
        samesite="none",
    )

    # Starlette's cookie API does not know the Partitioned attribute and
    # serializes SameSite=None with a lower-case value. Modify the existing
    # raw header rather than appending a second Set-Cookie header.
    raw_headers = response.headers.raw
    for index, (name, value) in enumerate(raw_headers):
        if name.lower() == b"set-cookie":
            value = value.replace(b"SameSite=none", b"SameSite=None")
            raw_headers[index] = (name, value + b"; Partitioned")
            break


def _config_response(domains: List[str]) -> JSONResponse:
    response = JSONResponse(content={"allowedDomains": domains})
    response.headers["Content-Security-Policy"] = store.frame_ancestors(
        domains
    )
    return response


@router.post("/auth/embed/jwt")
def exchange_embed_jwt(
    body: EmbedJwtBody,
    request: Request,
    db: Session = Depends(get_db),
):
    try:
        user, site, _app = verify_token(db, body.token, body.origin)
    except EmbedAuthError:
        # Token verification can flush replay-cache or usage updates before a
        # later check fails. None of those changes may survive a failed login.
        db.rollback()
        return JSONResponse(
            status_code=401,
            content={"detail": _INVALID_EMBEDDING_TOKEN},
        )

    settings = get_settings()
    signed_in, session_token = open_session(
        db, request, user, site, settings
    )
    payload = me_payload(db, signed_in)
    db.commit()

    response = JSONResponse(content=payload)
    _set_embed_session_cookie(response, session_token, settings)
    return response


@router.get("/embed/config")
def get_embed_config(
    site: str = "default",
    db: Session = Depends(get_db),
):
    site_row = (
        db.query(models.Site)
        .filter(models.Site.content_url == site)
        .one_or_none()
    )
    if site_row is None:
        return _config_response([])

    domains: List[str] = []
    for origin in store.site_domains(db, site_row.id):
        if origin not in domains:
            domains.append(origin)

    for app in store.list_apps(db, site_row.id):
        if not app.enabled:
            continue
        for origin in app.allowed_domains or []:
            if origin not in domains:
                domains.append(origin)

    return _config_response(domains)


@router.get("/admin/embed/apps")
def list_connected_apps(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    return [
        _app_payload(app)
        for app in store.list_apps(db, cur.site.id)
    ]


@router.post("/admin/embed/apps", status_code=201)
def create_connected_app(
    body: CreateConnectedAppBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    name = _validated_name(body.name)
    _ensure_unique_name(db, cur.site.id, name)

    try:
        app, plaintext_secret = store.create_app(
            db,
            cur.site.id,
            name,
            body.allowedDomains,
            cur.user.id,
        )
    except ValueError as exc:
        raise _bad_origin(exc) from exc

    payload = _app_payload(app)
    payload["secret"] = plaintext_secret
    db.commit()
    return payload


@router.patch("/admin/embed/apps/{app_id}")
def update_connected_app(
    app_id: str,
    body: UpdateConnectedAppBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    app = _get_app_or_404(db, cur.site.id, app_id)

    name: Optional[str] = None
    if body.name is not None:
        name = _validated_name(body.name)
        _ensure_unique_name(
            db,
            cur.site.id,
            name,
            exclude_id=app.id,
        )

    try:
        store.update_app(
            db,
            app,
            name=name,
            allowed_domains=body.allowedDomains,
            enabled=body.enabled,
        )
    except ValueError as exc:
        raise _bad_origin(exc) from exc

    payload = _app_payload(app)
    db.commit()
    return payload


@router.post("/admin/embed/apps/{app_id}/secret")
def rotate_connected_app_secret(
    app_id: str,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    app = _get_app_or_404(db, cur.site.id, app_id)
    plaintext_secret = store.rotate_secret(db, app)
    db.commit()
    return {"secret": plaintext_secret}


@router.delete("/admin/embed/apps/{app_id}", status_code=204)
def delete_connected_app(
    app_id: str,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    app = _get_app_or_404(db, cur.site.id, app_id)
    store.delete_app(db, app)
    db.commit()
    return Response(status_code=204)


@router.get("/admin/embed/domains")
def get_site_embed_domains(
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    return {"allowedDomains": store.site_domains(db, cur.site.id)}


@router.put("/admin/embed/domains")
def put_site_embed_domains(
    body: EmbedDomainsBody,
    cur: Current = Depends(current),
    db: Session = Depends(get_db),
):
    _require_site_admin(cur)
    try:
        store.set_site_domains(
            db,
            cur.site.id,
            body.allowedDomains,
        )
    except ValueError as exc:
        raise _bad_origin(exc) from exc

    domains = store.site_domains(db, cur.site.id)
    db.commit()
    return {"allowedDomains": domains}
