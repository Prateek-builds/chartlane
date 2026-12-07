# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Migration dashboard and public Tableau URL redirect endpoints."""
import os
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import RedirectResponse

from chartlane.api import server_guard
from chartlane.api.server_deps import Current, ServerRoute, current
from chartlane.migrate import redirects
from chartlane.migrate.state import MigrationState
from chartlane.server.errors import Forbidden


router = APIRouter(prefix="/api/migrate", route_class=ServerRoute)


def _state_path() -> str:
    configured = os.environ.get("CHARTLANE_MIGRATE_STATE")
    if configured:
        return configured
    home = os.environ.get("CHARTLANE_HOME") or str(Path.home() / ".chartlane")
    return str(Path(home) / "migrate" / "state.json")


def _load_state() -> MigrationState:
    """Read the state per request; migration commands may update it meanwhile."""
    return MigrationState(_state_path())


def _resolve(url: str) -> Optional[str]:
    table = _load_state().get("redirects") or {}
    return redirects.resolve(table, url)


def _require_admin(cur: Current) -> None:
    """Apply the server API's administrator authorization rules."""
    for name in (
        "check_admin",
        "ensure_admin",
        "assert_admin",
        "require_site_admin",
        "require_server_or_site_admin",
        "admin_required",
        "is_server_or_site_admin",
        "is_admin",
        "admin",
    ):
        guard = getattr(server_guard, name, None)
        if callable(guard):
            if guard(cur) is False:
                raise Forbidden("Administrator required")
            return

    # Compatibility with server guards that expose only the underlying role
    # attributes. Server administrators and either site-administrator role pass.
    for obj in (cur.user, cur.principal):
        if getattr(obj, "server_admin", False) or getattr(obj, "is_server_admin", False):
            return
    for obj in (cur.principal, cur.user):
        role = getattr(obj, "site_role", None) or getattr(obj, "role", None)
        role = getattr(role, "value", role)
        if role in (
            "ServerAdministrator",
            "SiteAdministratorCreator",
            "SiteAdministratorExplorer",
        ):
            return
    raise Forbidden("Administrator required")


@router.get("/summary")
def summary(cur: Current = Depends(current)) -> dict:
    _require_admin(cur)
    return _load_state().summary()


@router.get("/redirect")
def redirect(url: str) -> dict:
    destination = _resolve(url)
    if destination is None:
        raise HTTPException(status_code=404, detail="Unknown Tableau URL")
    return {"to": destination}


@router.get("/go/{path:path}")
def go(path: str, request: Request) -> RedirectResponse:
    source = "/" + path
    if request.url.query:
        source += "?" + request.url.query
    destination = _resolve(source)
    if destination is None:
        raise HTTPException(status_code=404, detail="Unknown Tableau URL")
    return RedirectResponse(destination, status_code=302)


def include(app: FastAPI) -> None:
    app.include_router(router)
