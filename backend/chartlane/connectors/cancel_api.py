# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""HTTP endpoint for cancelling the signed-in viewer's running queries."""

from collections.abc import Mapping
from typing import Any, Dict, Set

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from chartlane.api import server_guard
from chartlane.api.server_guard import Caller, get_caller
from chartlane.connectors import running


router = APIRouter()

QUERY_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"
_ADMIN_ROLES = {
    "admin",
    "administrator",
    "siteadmin",
    "siteadministrator",
    "siteadministratorcreator",
    "siteadministratorexplorer",
    "serveradmin",
    "systemadmin",
    "superuser",
}


class CancelRequest(BaseModel):
    query_id: str = Field(..., alias="queryId", pattern=QUERY_ID_PATTERN)


def _attribute(value: Any, name: str) -> Any:
    if isinstance(value, Mapping):
        return value.get(name)
    return getattr(value, name, None)


def _role_names(role: Any) -> Set[str]:
    """Normalize string, enum, mapping, and role-object representations."""
    candidates = [role]
    if isinstance(role, Mapping):
        candidates.extend(
            (role.get("value"), role.get("name"), role.get("role"))
        )
    elif not isinstance(role, str):
        candidates.extend(
            (getattr(role, "value", None), getattr(role, "name", None))
        )

    names: Set[str] = set()
    for candidate in candidates:
        if not isinstance(candidate, str):
            continue
        normalized = "".join(
            character for character in candidate.casefold()
            if character.isalnum()
        )
        if normalized:
            names.add(normalized)
    return names


def _has_admin_role(value: Any) -> bool:
    if value is None:
        return False

    for attribute in (
        "is_admin",
        "is_site_admin",
        "is_superuser",
    ):
        flag = _attribute(value, attribute)
        if callable(flag):
            try:
                flag = flag()
            except Exception:
                flag = False
        if isinstance(flag, str):
            flag = flag.strip().casefold() in {"1", "true", "yes"}
        if flag:
            return True

    for attribute in (
        "role",
        "site_role",
        "user_role",
        "roles",
        "site_roles",
    ):
        roles = _attribute(value, attribute)
        if isinstance(roles, (list, tuple, set, frozenset)):
            names: Set[str] = set()
            for role in roles:
                names.update(_role_names(role))
        else:
            names = _role_names(roles)
        if names.intersection(_ADMIN_ROLES):
            return True
    return False


def _is_admin(caller: Caller) -> bool:
    from chartlane.server import capabilities

    principal = getattr(getattr(caller, "cur", None), "principal", None)
    role = getattr(principal, "site_role", None)
    return isinstance(role, str) and capabilities.is_admin(role)


@router.post("/api/query/cancel")
def cancel_query(
    request: CancelRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, bool]:
    user = getattr(caller, "cur", None)
    viewer = getattr(caller, "viewer", None)
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in to cancel a query.")

    username = _attribute(viewer, "username") or _attribute(user, "username")
    if not isinstance(username, str) or not username:
        raise HTTPException(status_code=401, detail="Sign in to cancel a query.")

    return {
        "cancelled": running.cancel(
            request.query_id,
            username,
            is_admin=_is_admin(caller),
        )
    }
