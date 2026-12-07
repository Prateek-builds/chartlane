# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared FastAPI dependencies and error handling for the server API."""
import logging
from dataclasses import dataclass
from typing import Iterator

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from chartlane.server import access, models, security
from chartlane.server.bootstrap import get_session_factory
from chartlane.server.config import get_settings
from sqlalchemy.exc import OperationalError, TimeoutError as PoolTimeoutError

from chartlane.server.errors import Forbidden, ServerError, ServiceUnavailable, Unauthorized

logger = logging.getLogger(__name__)
_SERVER_ERROR_KEY = "chartlane.handled_server_error"


def get_db(request: Request) -> Iterator[Session]:
    session = get_session_factory()()
    try:
        yield session
        # ServerRoute converts ServerError into a response. Some FastAPI
        # versions then resume dependencies normally, so honour its error mark
        # rather than committing the failed request's flushed changes.
        if request.scope.get(_SERVER_ERROR_KEY):
            session.rollback()
        else:
            session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@dataclass
class Current:
    user: models.User
    site: models.Site
    principal: access.Principal
    session: models.AuthSession


def current(request: Request, db: Session = Depends(get_db)) -> Current:
    try:
        token = request.cookies.get(security.COOKIE_NAME)
        authorization = request.headers.get("Authorization", "")
        scheme, _, value = authorization.partition(" ")
        if scheme.lower() == "bearer":
            token = value.strip()
        if not token:
            raise ValueError("missing token")

        verified = security.verify_token(db, token, get_settings())
        if verified is None:
            raise ValueError("invalid token")
        user, site_id, auth_session = verified

        site = db.get(models.Site, site_id)
        if site is None:
            raise ValueError("unknown site")
        principal = access.principal_for(db, user, site_id)
        if principal is None:
            raise ValueError("no principal")
    except ServiceUnavailable:
        raise
    except (OperationalError, PoolTimeoutError) as exc:
        # A locked or restarting database says nothing about the session: report it as unavailable, not as signed out.
        raise ServiceUnavailable(security.DB_BUSY_MESSAGE) from exc
    except Exception as exc:
        if str(exc) in {"unknown site", "no principal"}:
            logger.warning("session token rejected: %s", exc)
        raise Unauthorized("Not signed in") from None

    return Current(
        user=user,
        site=site,
        principal=principal,
        session=auth_session,
    )


def require_csrf(request: Request) -> None:
    if (
        request.method.upper() in {"POST", "PUT", "PATCH", "DELETE"}
        and request.url.path not in {
            "/api/server/auth/signin",
            "/api/server/auth/sso/saml/acs",
            "/api/server/auth/embed/jwt",
        }
        and request.headers.get("X-ChartLane-Client") != "web"
    ):
        raise Forbidden("Missing client header")


class ServerRoute(APIRoute):
    def get_route_handler(self):
        original_handler = super().get_route_handler()

        async def handler(request: Request):
            try:
                return await original_handler(request)
            except ServerError as exc:
                request.scope[_SERVER_ERROR_KEY] = True
                return JSONResponse(
                    status_code=exc.status,
                    content={"detail": exc.detail},
                )

        return handler


def make_router() -> APIRouter:
    return APIRouter(
        prefix="/api/server",
        route_class=ServerRoute,
        dependencies=[Depends(require_csrf)],
    )
