# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP routes for managing the signed-in viewer's prompt credentials."""

import gc
from typing import Any, Dict, Set

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.data import get_caller
from chartlane.api.server_deps import get_db
from chartlane.api.server_guard import Caller
from chartlane.connectors.viewer_credentials import (
    delete_viewer_credentials,
    has_viewer_credentials,
    store_viewer_credentials,
)


router = APIRouter()
_CREDENTIALS_PATH = "/api/connect/credentials/{datasource_key}"
_METHODS = {"GET", "PUT", "DELETE"}


class ViewerCredentialsIn(BaseModel):
    user: str
    password: str


def _signed_in_viewer(caller: Caller) -> Any:
    viewer = caller.viewer
    username = getattr(viewer, "username", "") if viewer is not None else ""
    if caller.cur is None or not isinstance(username, str) or not username:
        raise HTTPException(
            status_code=401,
            detail="Sign in is required to manage viewer credentials",
        )
    return viewer


def _site_id(caller: Caller) -> int:
    if caller.cur is None:
        return 0
    site = getattr(caller.cur, "site", None)
    return int(getattr(site, "id", 0) or 0)


@router.get("/credentials/{datasource_key}")
def get_credentials_status(
    datasource_key: str,
    caller: Caller = Depends(get_caller),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    viewer = _signed_in_viewer(caller)
    return {
        "hasCredentials": has_viewer_credentials(
            db, datasource_key, viewer.username
        )
    }


@router.put("/credentials/{datasource_key}", status_code=204)
def put_credentials(
    datasource_key: str,
    body: ViewerCredentialsIn,
    caller: Caller = Depends(get_caller),
    db: Session = Depends(get_db),
) -> Response:
    viewer = _signed_in_viewer(caller)
    try:
        store_viewer_credentials(
            db,
            datasource_key,
            viewer,
            body.user,
            body.password,
            site_id=_site_id(caller),
        )
    except ValueError as error:
        # Validation messages never contain credential values.
        raise HTTPException(status_code=400, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail="Could not store viewer credentials",
        ) from error
    return Response(status_code=204)


@router.delete("/credentials/{datasource_key}", status_code=204)
def remove_credentials(
    datasource_key: str,
    caller: Caller = Depends(get_caller),
    db: Session = Depends(get_db),
) -> Response:
    viewer = _signed_in_viewer(caller)
    try:
        delete_viewer_credentials(db, datasource_key, viewer.username)
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail="Could not delete viewer credentials",
        ) from error
    return Response(status_code=204)


def _methods_at(target: Any, path: str) -> Set[str]:
    methods: Set[str] = set()
    for route in getattr(target, "routes", []):
        if getattr(route, "path", None) == path:
            methods.update(getattr(route, "methods", None) or ())
    return methods


def install() -> None:
    """Install the routes on the connect router and running ChartLane apps.

    Router installation covers applications assembled after this import. The
    application pass supports embedded servers that imported this optional
    feature after their FastAPI application had already been assembled.
    """
    from chartlane.connectors import api as connect_api

    if not _METHODS.issubset(_methods_at(connect_api.router, _CREDENTIALS_PATH)):
        connect_api.router.include_router(router)

    for candidate in gc.get_objects():
        if not isinstance(candidate, FastAPI):
            continue
        if not _methods_at(candidate, "/api/connect/kinds"):
            continue
        if not _METHODS.issubset(_methods_at(candidate, _CREDENTIALS_PATH)):
            candidate.include_router(router, prefix="/api/connect")


install()


__all__ = ["ViewerCredentialsIn", "install", "router"]
