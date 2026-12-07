# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST write endpoints for site users, groups, and group membership."""
import secrets
import string
from typing import Any, Dict, Mapping, Optional

from fastapi import APIRouter, Body, Depends, Response
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import admin

from .common import RestError, iso, rest_current, site_guard
from .errors import invalid_attribute, missing_attribute, not_found, translate


router = APIRouter()

_PASSWORD_ALPHABET = string.ascii_letters + string.digits


def _section(body: Any, name: str) -> Mapping[str, Any]:
    if not isinstance(body, Mapping) or name not in body or body[name] is None:
        raise missing_attribute(name)
    section = body[name]
    if not isinstance(section, Mapping):
        raise invalid_attribute(name)
    return section


def _required(section: Mapping[str, Any], name: str) -> Any:
    if name not in section or section[name] is None:
        raise missing_attribute(name)
    return section[name]


def _string(value: Any, name: str) -> str:
    if not isinstance(value, str):
        raise invalid_attribute(name)
    return value


def _path_id(value: str, resource: str) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        raise not_found(resource) from None
    if parsed < 1:
        raise not_found(resource)
    return parsed


def _member_id(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise invalid_attribute("id")
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        raise invalid_attribute("id") from None
    if parsed < 1:
        raise invalid_attribute("id")
    return parsed


def _random_password() -> str:
    return "".join(secrets.choice(_PASSWORD_ALPHABET) for _ in range(24))


def _auth_setting(auth_source: Optional[str]) -> str:
    source = (auth_source or "local").strip().casefold()
    return {
        "local": "ServerDefault",
        "ldap": "ServerDefault",
        "saml": "SAML",
        "openid": "OpenID",
        "oidc": "OpenID",
        "kerberos": "Kerberos",
        "mutualssl": "MutualSSL",
        "mutual_ssl": "MutualSSL",
    }.get(source, "ServerDefault")


def _user_payload(row: Mapping[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row["id"]),
        "name": row["username"],
        "fullName": row.get("displayName"),
        "email": row.get("email"),
        "siteRole": row["siteRole"],
        "authSetting": _auth_setting(row.get("authSource")),
        "lastLogin": iso(row.get("lastLogin")),
    }


def _group_payload(row: Mapping[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "domain": {"name": row["domain"]},
    }


@router.post("/sites/{site_id}/users", status_code=201)
def create_site_user(
    site_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Create a user or add an existing local account to the token's site."""
    site_guard(cur, site_id)
    section = _section(body, "user")

    username = _string(_required(section, "name"), "name")
    site_role = _string(_required(section, "siteRole"), "siteRole")

    if "fullName" in section:
        full_name = _string(section["fullName"], "fullName")
    else:
        full_name = username

    email = section.get("email")
    if email is not None:
        email = _string(email, "email")

    if "password" in section:
        password = _string(section["password"], "password")
    else:
        password = _random_password()

    with translate("User"):
        row = admin.create_user(
            db,
            cur.principal,
            username,
            full_name,
            email,
            password,
            site_role,
        )
    return {"user": _user_payload(row)}


@router.put("/sites/{site_id}/users/{user_id}")
def update_site_user(
    site_id: str,
    user_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Update only the supplied user attributes and optionally reset password."""
    site_guard(cur, site_id)
    target_id = _path_id(user_id, "User")
    section = _section(body, "user")

    changes: Dict[str, Any] = {}
    if "fullName" in section:
        changes["displayName"] = _string(section["fullName"], "fullName")
    if "email" in section:
        email = section["email"]
        if email is not None:
            email = _string(email, "email")
        changes["email"] = email
    if "siteRole" in section:
        changes["siteRole"] = _string(section["siteRole"], "siteRole")

    password: Optional[str] = None
    if "password" in section:
        password = _string(section["password"], "password")

    with translate("User"):
        row = admin.update_user(db, cur.principal, target_id, changes)
        if password is not None:
            admin.reset_password(db, cur.principal, target_id, password)
    return {"user": _user_payload(row)}


@router.delete("/sites/{site_id}/users/{user_id}", status_code=204)
def delete_site_user(
    site_id: str,
    user_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Remove a user from the site and delete the account when possible."""
    site_guard(cur, site_id)
    target_id = _path_id(user_id, "User")
    with translate("User"):
        admin.delete_user(db, cur.principal, target_id)
    return Response(status_code=204)


@router.post("/sites/{site_id}/groups", status_code=201)
def create_site_group(
    site_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Create a local group on the token's site."""
    site_guard(cur, site_id)
    section = _section(body, "group")
    name = _string(_required(section, "name"), "name")

    try:
        with translate("Group"):
            row = admin.create_group(db, cur.principal, name)
    except RestError as exc:
        # Every conflict from create_group is a duplicate local group name.
        # This operation uses the group-specific REST conflict code rather
        # than the generic service-conflict code.
        if exc.status == 409:
            raise RestError(409, "409002", exc.summary, exc.detail) from exc
        raise
    return {"group": _group_payload(row)}


@router.put("/sites/{site_id}/groups/{group_id}")
def rename_site_group(
    site_id: str,
    group_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Rename a mutable local group."""
    site_guard(cur, site_id)
    target_id = _path_id(group_id, "Group")
    section = _section(body, "group")
    name = _string(_required(section, "name"), "name")

    with translate("Group"):
        row = admin.rename_group(db, cur.principal, target_id, name)
    return {"group": _group_payload(row)}


@router.delete("/sites/{site_id}/groups/{group_id}", status_code=204)
def delete_site_group(
    site_id: str,
    group_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Delete a group, its memberships, and its permission rules."""
    site_guard(cur, site_id)
    target_id = _path_id(group_id, "Group")
    with translate("Group"):
        admin.delete_group(db, cur.principal, target_id)
    return Response(status_code=204)


@router.post("/sites/{site_id}/groups/{group_id}/users")
def add_group_user(
    site_id: str,
    group_id: str,
    body: Dict[str, Any] = Body(...),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Add a site user while preserving the group's existing membership."""
    site_guard(cur, site_id)
    target_group_id = _path_id(group_id, "Group")
    section = _section(body, "user")
    target_user_id = _member_id(_required(section, "id"))

    with translate("Group"):
        members = admin.group_members(db, cur.principal, target_group_id)
        # Besides enforcing administrator access before user existence is
        # revealed, this supplies the site roster needed to distinguish an
        # unknown user from other membership validation failures.
        site_users = admin.list_users(db, cur.principal)

    site_user_ids = {int(row["id"]) for row in site_users}
    if target_user_id not in site_user_ids:
        raise RestError(404, "404000", "Not Found", "User not found")

    member_ids = {int(member["id"]) for member in members}
    member_ids.add(target_user_id)

    with translate("Group"):
        admin.set_group_members(
            db,
            cur.principal,
            target_group_id,
            sorted(member_ids),
        )

    return {"user": {"id": str(target_user_id)}}


@router.delete(
    "/sites/{site_id}/groups/{group_id}/users/{user_id}",
    status_code=204,
)
def remove_group_user(
    site_id: str,
    group_id: str,
    user_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> Response:
    """Remove a user from a group while preserving all other members."""
    site_guard(cur, site_id)
    target_group_id = _path_id(group_id, "Group")
    target_user_id = _path_id(user_id, "User")

    with translate("Group"):
        members = admin.group_members(db, cur.principal, target_group_id)
        remaining = [
            int(member["id"])
            for member in members
            if int(member["id"]) != target_user_id
        ]
        admin.set_group_members(
            db,
            cur.principal,
            target_group_id,
            remaining,
        )
    return Response(status_code=204)
