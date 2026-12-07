# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""REST endpoints for site users, groups, and group membership."""
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from chartlane.api.server_deps import Current, get_db
from chartlane.server import models

from .common import (
    RestError,
    apply_query,
    iso,
    paged,
    parse_filter,
    parse_paging,
    parse_sort,
    rest_current,
    site_guard,
)


router = APIRouter()

_USER_FIELDS = {
    "name": "str",
    "siteRole": "str",
    "email": "str",
}
_GROUP_FIELDS = {
    "name": "str",
}


def _is_admin(cur: Current) -> bool:
    role = getattr(cur.principal, "site_role", "") or ""
    return (
        bool(getattr(cur.user, "server_admin", False))
        or role == "ServerAdministrator"
        or role.startswith("SiteAdministrator")
    )


def _require_admin(cur: Current) -> None:
    if not _is_admin(cur):
        raise RestError(
            403,
            "403002",
            "Forbidden",
            "An administrator site role is required for this operation",
        )


def _not_found(resource: str) -> RestError:
    return RestError(
        404,
        "404000",
        "Not Found",
        "%s not found" % resource,
    )


def _path_id(value: str, resource: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        raise _not_found(resource) from None


def _auth_setting(user: models.User) -> str:
    source = (user.auth_source or "local").strip().casefold()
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


def _user_row(
    user: models.User,
    site_user: models.SiteUser,
) -> Dict[str, Any]:
    last_login = site_user.last_login or user.last_login
    return {
        "id": str(user.id),
        "name": user.username,
        "fullName": user.display_name,
        "email": user.email,
        "siteRole": site_user.site_role,
        "authSetting": _auth_setting(user),
        "lastLogin": iso(last_login),
    }


def _paged_users(
    pairs: List[Tuple[models.User, models.SiteUser]],
    filter_text: Optional[str],
    sort_text: Optional[str],
    page_size: Optional[str],
    page_number: Optional[str],
) -> dict:
    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter_text, _USER_FIELDS)
    sorts = parse_sort(sort_text, _USER_FIELDS)
    rows = [_user_row(user, site_user) for user, site_user in pairs]
    page_rows, total = apply_query(rows, filters, sorts, size, number)
    return paged("users", "user", page_rows, total, size, number)


def _site_users(
    db: Session,
    site_id: int,
) -> List[Tuple[models.User, models.SiteUser]]:
    return (
        db.query(models.User, models.SiteUser)
        .join(models.SiteUser, models.SiteUser.user_id == models.User.id)
        .filter(models.SiteUser.site_id == site_id)
        .all()
    )


@router.get("/sites/{site_id}/users")
def list_users(
    site_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter: Optional[str] = Query(None),
    sort: Optional[str] = Query(None),
    fields: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """List users on the token's site; restricted to administrators."""
    site_guard(cur, site_id)
    _require_admin(cur)
    # The fields parameter is accepted for REST compatibility and ignored.
    _ = fields
    return _paged_users(
        _site_users(db, cur.site.id),
        filter,
        sort,
        page_size,
        page_number,
    )


@router.get("/sites/{site_id}/users/{user_id}")
def get_user(
    site_id: str,
    user_id: str,
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """Return a site user; non-administrators may only return themselves."""
    site_guard(cur, site_id)
    target_id = _path_id(user_id, "User")

    if not _is_admin(cur) and target_id != cur.user.id:
        raise RestError(
            403,
            "403002",
            "Forbidden",
            "Users may only retrieve their own user record",
        )

    pair = (
        db.query(models.User, models.SiteUser)
        .join(models.SiteUser, models.SiteUser.user_id == models.User.id)
        .filter(
            models.SiteUser.site_id == cur.site.id,
            models.User.id == target_id,
        )
        .one_or_none()
    )
    if pair is None:
        raise _not_found("User")

    user, site_user = pair
    return {"user": _user_row(user, site_user)}


@router.get("/sites/{site_id}/groups")
def list_groups(
    site_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter: Optional[str] = Query(None),
    sort: Optional[str] = Query(None),
    fields: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """List groups on the token's site; restricted to administrators."""
    site_guard(cur, site_id)
    _require_admin(cur)
    _ = fields

    size, number = parse_paging(page_size, page_number)
    filters = parse_filter(filter, _GROUP_FIELDS)
    sorts = parse_sort(sort, _GROUP_FIELDS)

    groups = (
        db.query(models.Group)
        .filter(models.Group.site_id == cur.site.id)
        .all()
    )
    rows = [
        {
            "id": str(group.id),
            "name": group.name,
            "domain": {"name": group.domain},
        }
        for group in groups
    ]
    page_rows, total = apply_query(rows, filters, sorts, size, number)
    return paged("groups", "group", page_rows, total, size, number)


@router.get("/sites/{site_id}/groups/{group_id}/users")
def list_group_users(
    site_id: str,
    group_id: str,
    page_size: Optional[str] = Query(None, alias="pageSize"),
    page_number: Optional[str] = Query(None, alias="pageNumber"),
    filter: Optional[str] = Query(None),
    sort: Optional[str] = Query(None),
    fields: Optional[str] = Query(None),
    cur: Current = Depends(rest_current),
    db: Session = Depends(get_db),
) -> dict:
    """List the site users who belong to a group."""
    site_guard(cur, site_id)
    _require_admin(cur)
    _ = fields
    target_id = _path_id(group_id, "Group")

    group = (
        db.query(models.Group)
        .filter(
            models.Group.id == target_id,
            models.Group.site_id == cur.site.id,
        )
        .one_or_none()
    )
    if group is None:
        raise _not_found("Group")

    pairs = (
        db.query(models.User, models.SiteUser)
        .join(models.SiteUser, models.SiteUser.user_id == models.User.id)
        .join(models.GroupUser, models.GroupUser.user_id == models.User.id)
        .filter(
            models.GroupUser.group_id == group.id,
            models.SiteUser.site_id == cur.site.id,
        )
        .all()
    )
    return _paged_users(pairs, filter, sort, page_size, page_number)
