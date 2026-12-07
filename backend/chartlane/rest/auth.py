# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST authentication, server information, and personal access tokens."""
import secrets
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

import sqlalchemy as sa
from fastapi import APIRouter, Body, Depends, Request, Response
from sqlalchemy.orm import Mapped, Session, mapped_column

from chartlane.api.server_deps import Current, get_db
from chartlane.rest.common import RestError, iso, rest_current, site_guard
from chartlane.server import (
    access,
    auth_providers,
    capabilities,
    models,
    provisioning,
    security,
)
from chartlane.server.config import get_settings
from chartlane.server.db import Base

router = APIRouter()


class PersonalAccessToken(Base):
    __tablename__ = "personal_access_tokens"
    __table_args__ = (
        sa.UniqueConstraint(
            "user_id",
            "name",
            name="uq_personal_access_tokens_user_name",
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(sa.String(255))
    secret_hash: Mapped[str] = mapped_column(sa.String(255))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime,
        default=models.utcnow,
    )
    last_used_at: Mapped[Optional[datetime]] = mapped_column(
        sa.DateTime,
        nullable=True,
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        sa.DateTime,
        nullable=True,
    )


def create_pat(
    db: Session,
    user: models.User,
    name: str,
    days: Optional[int] = None,
) -> str:
    """Create a token for ``user`` and return its one-time plaintext secret."""
    now = models.utcnow()
    secret = secrets.token_urlsafe(32)
    token = PersonalAccessToken(
        user_id=user.id,
        name=name,
        secret_hash=security.hash_password(secret),
        created_at=now,
        last_used_at=None,
        expires_at=now + timedelta(days=days) if days is not None else None,
    )
    db.add(token)
    db.flush()
    return secret


def list_pats(
    db: Session,
    user: models.User,
) -> List[PersonalAccessToken]:
    """Return a user's tokens without exposing any secret material."""
    return (
        db.query(PersonalAccessToken)
        .filter(PersonalAccessToken.user_id == user.id)
        .order_by(PersonalAccessToken.name, PersonalAccessToken.id)
        .all()
    )


def delete_pat(db: Session, user: models.User, name: str) -> bool:
    """Delete one of a user's tokens, returning whether it existed."""
    token = (
        db.query(PersonalAccessToken)
        .filter(
            PersonalAccessToken.user_id == user.id,
            PersonalAccessToken.name == name,
        )
        .one_or_none()
    )
    if token is None:
        return False
    db.delete(token)
    db.flush()
    return True


def _signin_error() -> RestError:
    # All credential, token, account, and site failures deliberately share the
    # same response so the response cannot identify which part was invalid.
    return RestError(
        401,
        "401001",
        "Signin Error",
        "Invalid credentials",
    )


def _credentials_and_site(
    db: Session,
    body: Any,
) -> Tuple[Dict[str, Any], models.Site]:
    if not isinstance(body, dict):
        raise _signin_error()
    credentials = body.get("credentials")
    if not isinstance(credentials, dict):
        raise _signin_error()

    site_body = credentials.get("site")
    if site_body is None:
        site_body = {}
    if not isinstance(site_body, dict):
        raise _signin_error()

    content_url = site_body.get("contentUrl", "")
    if not isinstance(content_url, str):
        raise _signin_error()
    if content_url == "":
        content_url = "default"

    site = (
        db.query(models.Site)
        .filter(models.Site.content_url == content_url)
        .one_or_none()
    )
    if site is None:
        raise _signin_error()
    return credentials, site


def _authenticate_password(
    db: Session,
    username: str,
    password: str,
    site: models.Site,
) -> Optional[models.User]:
    """Use the same external-provider and local authentication flow as M7."""
    settings = get_settings()
    user = None

    for provider in auth_providers.build_providers(settings):
        identity = provider.authenticate(username, password)
        if identity is not None:
            user = provisioning.sync_identity(
                db,
                identity,
                site.id,
                settings,
            )
            break

    if user is None and "local" in settings.auth_providers:
        user = security.authenticate_local(db, username, password)

    return user


def _authenticate_pat(
    db: Session,
    name: str,
    secret: str,
) -> Tuple[Optional[models.User], Optional[PersonalAccessToken]]:
    # Token names are unique per user, not necessarily across the whole server.
    candidates = (
        db.query(PersonalAccessToken)
        .filter(PersonalAccessToken.name == name)
        .order_by(PersonalAccessToken.id)
        .all()
    )
    now = models.utcnow()

    for token in candidates:
        if not security.verify_password(secret, token.secret_hash):
            continue
        if token.expires_at is not None and token.expires_at <= now:
            return None, None

        user = db.get(models.User, token.user_id)
        if user is None or not bool(user.active):
            return None, None
        return user, token

    return None, None


@router.post("/auth/signin")
def signin(
    request: Request,
    body: Any = Body(default=None),
    db: Session = Depends(get_db),
):
    credentials, site = _credentials_and_site(db, body)
    settings = get_settings()
    pat = None

    is_pat_signin = (
        "personalAccessTokenName" in credentials
        or "personalAccessTokenSecret" in credentials
    )
    if is_pat_signin:
        pat_name = credentials.get("personalAccessTokenName")
        pat_secret = credentials.get("personalAccessTokenSecret")
        if (
            not isinstance(pat_name, str)
            or not isinstance(pat_secret, str)
            or not pat_name
            or not pat_secret
        ):
            raise _signin_error()
        user, pat = _authenticate_pat(db, pat_name, pat_secret)
    else:
        username = credentials.get("name")
        password = credentials.get("password")
        if not isinstance(username, str) or not isinstance(password, str):
            raise _signin_error()
        user = _authenticate_password(
            db,
            username.strip(),
            password,
            site,
        )

    if user is None:
        # Preserve local authentication's consecutive-failure and lockout
        # updates before the request's error handling rolls back its session.
        db.commit()
        raise _signin_error()

    if not bool(user.active):
        raise _signin_error()

    principal = access.principal_for(db, user, site.id)
    if principal is None:
        raise _signin_error()

    if pat is not None:
        pat.last_used_at = models.utcnow()
        db.flush()

    token, _ = security.issue_session(
        db,
        user,
        site.id,
        settings,
        user_agent=request.headers.get("user-agent", ""),
    )
    db.commit()

    return {
        "credentials": {
            "site": {
                "id": str(site.id),
                "contentUrl": site.content_url,
            },
            "user": {"id": str(user.id)},
            "token": token,
        }
    }


@router.post("/auth/signout", status_code=204)
def signout(
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
):
    security.revoke_session(db, cur.session.id)
    db.commit()
    return Response(status_code=204)


@router.get("/serverinfo")
def serverinfo():
    return {
        "serverInfo": {
            "productVersion": {
                "value": "ChartLane 0.1",
                "build": "0.1",
            },
            "restApiVersion": "3.22",
        }
    }


def _is_site_admin(cur: Current) -> bool:
    return bool(cur.user.server_admin) or capabilities.is_admin(
        cur.principal.site_role
    )


def _pat_target_user(
    db: Session,
    cur: Current,
    site_id: str,
    user_id: int,
) -> models.User:
    site_guard(cur, site_id)

    if cur.user.id != user_id and not _is_site_admin(cur):
        raise RestError(
            403,
            "403002",
            "Forbidden",
            "Only the user or a site administrator may manage these tokens",
        )

    target = db.get(models.User, user_id)
    if target is None:
        raise RestError(404, "404000", "Not Found", "User not found")

    if target.id != cur.user.id:
        membership = (
            db.query(models.SiteUser)
            .filter(
                models.SiteUser.site_id == cur.site.id,
                models.SiteUser.user_id == target.id,
            )
            .one_or_none()
        )
        if membership is None:
            raise RestError(404, "404000", "Not Found", "User not found")

    return target


def _pat_payload(token: PersonalAccessToken) -> Dict[str, Any]:
    return {
        "id": str(token.id),
        "name": token.name,
        "createdAt": iso(token.created_at),
        "lastUsedAt": (
            iso(token.last_used_at)
            if token.last_used_at is not None
            else None
        ),
        "expiresAt": (
            iso(token.expires_at) if token.expires_at is not None else None
        ),
    }


@router.get("/sites/{site_id}/users/{user_id}/personalAccessTokens")
def list_personal_access_tokens(
    site_id: str,
    user_id: int,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
):
    target = _pat_target_user(db, cur, site_id, user_id)
    return {
        "personalAccessTokens": {
            "personalAccessToken": [
                _pat_payload(token) for token in list_pats(db, target)
            ]
        }
    }


@router.post(
    "/sites/{site_id}/users/{user_id}/personalAccessTokens",
    status_code=201,
)
def create_personal_access_token(
    site_id: str,
    user_id: int,
    body: Any = Body(default=None),
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
):
    target = _pat_target_user(db, cur, site_id, user_id)

    token_body = body.get("personalAccessToken") if isinstance(body, dict) else None
    name = token_body.get("name") if isinstance(token_body, dict) else None
    if not isinstance(name, str):
        raise RestError(
            400,
            "400000",
            "Bad Request",
            "A personal access token name is required",
        )
    name = name.strip()
    if not name or len(name) > 255:
        raise RestError(
            400,
            "400000",
            "Bad Request",
            "The personal access token name is invalid",
        )

    existing = (
        db.query(PersonalAccessToken.id)
        .filter(
            PersonalAccessToken.user_id == target.id,
            PersonalAccessToken.name == name,
        )
        .one_or_none()
    )
    if existing is not None:
        raise RestError(
            409,
            "409000",
            "Conflict",
            "A personal access token with this name already exists",
        )

    secret = create_pat(db, target, name)
    return {"personalAccessToken": {"name": name, "secret": secret}}


@router.delete(
    "/sites/{site_id}/users/{user_id}/personalAccessTokens/{name}",
    status_code=204,
)
def delete_personal_access_token(
    site_id: str,
    user_id: int,
    name: str,
    db: Session = Depends(get_db),
    cur: Current = Depends(rest_current),
):
    target = _pat_target_user(db, cur, site_id, user_id)
    if not delete_pat(db, target, name):
        raise RestError(
            404,
            "404000",
            "Not Found",
            "Personal access token not found",
        )
    return Response(status_code=204)
