# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""User and group administration services.

Services flush their changes but leave transaction commits to the caller.
"""
from typing import Any, Dict, List, Optional, Sequence, Tuple

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import limits
from .access import ALL_USERS, Principal, ensure_all_users_group
from .capabilities import ADMIN_ROLES, SITE_ROLES, is_admin
from .errors import BadInput, Conflict, Forbidden, NotFound
from .models import (
    AuthSession,
    DataSource,
    Favorite,
    Group,
    GroupUser,
    PermissionRule,
    Project,
    SiteUser,
    User,
    Workbook,
)
from .security import hash_password


def _require_admin(principal: Principal) -> None:
    if not is_admin(principal.site_role):
        raise Forbidden("Site administrator required")


def _user_row(user: User, membership: SiteUser) -> Dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "displayName": user.display_name,
        "email": user.email,
        "siteRole": membership.site_role,
        "active": bool(user.active),
        "authSource": user.auth_source,
        "lastLogin": membership.last_login or user.last_login,
    }


def _site_user(db: Session, site_id: int, user_id: int) -> Tuple[User, SiteUser]:
    user = db.get(User, user_id)
    membership = (
        db.query(SiteUser)
        .filter(SiteUser.site_id == site_id, SiteUser.user_id == user_id)
        .one_or_none()
    )
    if user is None or membership is None:
        raise NotFound("User not found")
    return user, membership


def _site_user_query(db: Session, site_id: int):
    return (
        db.query(User, SiteUser)
        .join(SiteUser, SiteUser.user_id == User.id)
        .filter(SiteUser.site_id == site_id)
    )


def _like_pattern(value: str) -> str:
    escaped = (
        value.replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )
    return "%" + escaped + "%"


def list_users(
    db: Session,
    principal: Principal,
    search: Optional[str] = None,
    role: Optional[str] = None,
) -> List[Dict[str, Any]]:
    _require_admin(principal)
    query = _site_user_query(db, principal.site_id)
    if search:
        pattern = _like_pattern(search)
        query = query.filter(
            or_(
                User.username.ilike(pattern, escape="\\"),
                User.display_name.ilike(pattern, escape="\\"),
                User.email.ilike(pattern, escape="\\"),
            )
        )
    if role:
        query = query.filter(SiteUser.site_role == role)
    rows = query.order_by(User.username, User.id).all()
    return [_user_row(user, membership) for user, membership in rows]


def _validate_role(role: str, principal: Principal) -> None:
    if role not in SITE_ROLES:
        raise BadInput("Unknown site role")
    if role == "ServerAdministrator" and not principal.server_admin:
        raise Forbidden("Only a server administrator can assign ServerAdministrator")


def create_user(
    db: Session,
    principal: Principal,
    username: str,
    display_name: str,
    email: Optional[str],
    password: str,
    site_role: str,
) -> Dict[str, Any]:
    _require_admin(principal)
    username = username.strip()
    if not 1 <= len(username) <= 100:
        raise BadInput("Username must contain 1 to 100 characters")
    if len(password) < 8:
        raise BadInput("Password must contain at least 8 characters")
    _validate_role(site_role, principal)

    user = (
        db.query(User)
        .filter(User.username == username, User.domain == "local")
        .one_or_none()
    )
    if user is not None:
        if user.auth_source != "local":
            raise Conflict("Username already exists")
        existing = (
            db.query(SiteUser)
            .filter(
                SiteUser.site_id == principal.site_id,
                SiteUser.user_id == user.id,
            )
            .one_or_none()
        )
        if existing is not None:
            raise Conflict("User already belongs to this site")
        # Existing accounts retain their global profile and credentials.
    else:
        user = User(
            username=username,
            domain="local",
            display_name=display_name,
            email=email,
            auth_source="local",
            password_hash=hash_password(password),
        )
        db.add(user)
        db.flush()

    limits.check_new_user(db, principal.site_id)
    membership = SiteUser(
        site_id=principal.site_id,
        user_id=user.id,
        site_role=site_role,
    )
    db.add(membership)
    db.flush()
    return _user_row(user, membership)


def _ensure_admin_remains(
    db: Session,
    membership: SiteUser,
    new_role: str,
) -> None:
    if not is_admin(membership.site_role) or is_admin(new_role):
        return
    server_admin = (
        db.query(User.id).filter(User.server_admin.is_(True)).first()
    )
    if server_admin is not None:
        return
    other_admins = (
        db.query(SiteUser)
        .filter(
            SiteUser.site_id == membership.site_id,
            SiteUser.id != membership.id,
            SiteUser.site_role.in_(tuple(ADMIN_ROLES)),
        )
        .count()
    )
    if other_admins == 0:
        raise Conflict("The site must retain an administrator")


def update_user(
    db: Session,
    principal: Principal,
    user_id: int,
    changes: Dict[str, Any],
) -> Dict[str, Any]:
    _require_admin(principal)
    user, membership = _site_user(db, principal.site_id, user_id)

    if "displayName" in changes and changes["displayName"] is None:
        raise BadInput("displayName cannot be null")
    if "active" in changes and changes["active"] is None:
        raise BadInput("active cannot be null")

    if "siteRole" in changes:
        new_role = changes["siteRole"]
        _validate_role(new_role, principal)
        _ensure_admin_remains(db, membership, new_role)
        membership.site_role = new_role
    if "displayName" in changes:
        user.display_name = changes["displayName"]
    if "email" in changes:
        user.email = changes["email"]
    if "active" in changes:
        user.active = changes["active"]

    db.flush()
    return _user_row(user, membership)


def delete_user(db: Session, principal: Principal, user_id: int) -> None:
    _require_admin(principal)
    if principal.user_id == user_id:
        raise Conflict("You cannot delete yourself")
    user, membership = _site_user(db, principal.site_id, user_id)
    site_id = principal.site_id

    group_ids = [
        row[0]
        for row in db.query(Group.id).filter(Group.site_id == site_id).all()
    ]
    if group_ids:
        db.query(GroupUser).filter(
            GroupUser.user_id == user.id,
            GroupUser.group_id.in_(group_ids),
        ).delete(synchronize_session=False)

    db.query(Favorite).filter(
        Favorite.user_id == user.id,
        Favorite.site_id == site_id,
    ).delete(synchronize_session=False)
    db.query(AuthSession).filter(
        AuthSession.user_id == user.id,
        AuthSession.site_id == site_id,
    ).update({"revoked": True}, synchronize_session=False)

    for model in (Project, Workbook, DataSource):
        db.query(model).filter(
            model.site_id == site_id,
            model.owner_id == user.id,
        ).update(
            {"owner_id": principal.user_id},
            synchronize_session=False,
        )

    db.delete(membership)
    db.flush()
    other_site = (
        db.query(SiteUser.id)
        .filter(SiteUser.user_id == user.id, SiteUser.site_id != site_id)
        .first()
    )
    if other_site is None and not bool(user.server_admin):
        # History (revisions, comments, usage events) may still point at the user:
        # keep the row, deactivated, when it cannot be deleted.
        try:
            with db.begin_nested():
                db.delete(user)
                db.flush()
        except IntegrityError:
            db.expire(user)
            user.active = False
    db.flush()


def reset_password(
    db: Session,
    principal: Principal,
    user_id: int,
    password: str,
) -> None:
    _require_admin(principal)
    user, _ = _site_user(db, principal.site_id, user_id)
    if user.auth_source != "local":
        raise BadInput("Passwords can only be reset for local users")
    if len(password) < 8:
        raise BadInput("Password must contain at least 8 characters")
    user.password_hash = hash_password(password)
    user.failed_logins = 0
    user.locked_until = None
    db.flush()


def _is_all_users(group: Group) -> bool:
    return group.name == ALL_USERS and group.domain == "local"


def _all_users_count(db: Session, site_id: int) -> int:
    return (
        db.query(SiteUser)
        .filter(
            SiteUser.site_id == site_id,
            SiteUser.site_role != "Unlicensed",
        )
        .count()
    )


def _group_row(group: Group, member_count: int) -> Dict[str, Any]:
    return {
        "id": group.id,
        "name": group.name,
        "domain": group.domain,
        "source": group.source,
        "memberCount": member_count,
    }


def _member_count(db: Session, group: Group) -> int:
    if _is_all_users(group):
        return _all_users_count(db, group.site_id)
    return (
        db.query(GroupUser)
        .filter(GroupUser.group_id == group.id)
        .count()
    )


def list_groups(db: Session, principal: Principal) -> List[Dict[str, Any]]:
    ensure_all_users_group(db, principal.site_id)
    groups = (
        db.query(Group)
        .filter(Group.site_id == principal.site_id)
        .order_by(Group.name, Group.id)
        .all()
    )
    count_rows = (
        db.query(GroupUser.group_id, func.count(GroupUser.user_id))
        .join(Group, Group.id == GroupUser.group_id)
        .filter(Group.site_id == principal.site_id)
        .group_by(GroupUser.group_id)
        .all()
    )
    counts = {group_id: count for group_id, count in count_rows}
    all_users_count = _all_users_count(db, principal.site_id)
    return [
        _group_row(
            group,
            all_users_count if _is_all_users(group) else counts.get(group.id, 0),
        )
        for group in groups
    ]


def _get_group(db: Session, site_id: int, group_id: int) -> Group:
    group = (
        db.query(Group)
        .filter(Group.id == group_id, Group.site_id == site_id)
        .one_or_none()
    )
    if group is None:
        raise NotFound("Group not found")
    return group


def _clean_group_name(name: str) -> str:
    name = name.strip()
    if not 1 <= len(name) <= 255:
        raise BadInput("Group name must contain 1 to 255 characters")
    return name


def create_group(db: Session, principal: Principal, name: str) -> Dict[str, Any]:
    _require_admin(principal)
    name = _clean_group_name(name)
    existing = (
        db.query(Group)
        .filter(
            Group.site_id == principal.site_id,
            Group.name == name,
            Group.domain == "local",
        )
        .one_or_none()
    )
    if existing is not None:
        raise Conflict("Group name already exists")
    group = Group(
        site_id=principal.site_id,
        name=name,
        domain="local",
        source="local",
    )
    db.add(group)
    db.flush()
    return _group_row(group, 0)


def rename_group(
    db: Session,
    principal: Principal,
    group_id: int,
    name: str,
) -> Dict[str, Any]:
    _require_admin(principal)
    group = _get_group(db, principal.site_id, group_id)
    if _is_all_users(group):
        raise Conflict("All Users cannot be changed")
    if group.source == "ldap":
        raise Conflict("LDAP groups cannot be changed")
    name = _clean_group_name(name)
    duplicate = (
        db.query(Group)
        .filter(
            Group.site_id == principal.site_id,
            Group.name == name,
            Group.domain == group.domain,
            Group.id != group.id,
        )
        .one_or_none()
    )
    if duplicate is not None:
        raise Conflict("Group name already exists")
    group.name = name
    db.flush()
    return _group_row(group, _member_count(db, group))


def delete_group(db: Session, principal: Principal, group_id: int) -> None:
    _require_admin(principal)
    group = _get_group(db, principal.site_id, group_id)
    if _is_all_users(group):
        raise Conflict("All Users cannot be deleted")
    db.query(GroupUser).filter(GroupUser.group_id == group.id).delete(
        synchronize_session=False
    )
    db.query(PermissionRule).filter(
        PermissionRule.site_id == principal.site_id,
        PermissionRule.grantee_type == "group",
        PermissionRule.grantee_id == group.id,
    ).delete(synchronize_session=False)
    db.delete(group)
    db.flush()


def group_members(
    db: Session,
    principal: Principal,
    group_id: int,
) -> List[Dict[str, Any]]:
    group = _get_group(db, principal.site_id, group_id)
    is_member = _is_all_users(group) or (
        db.query(GroupUser)
        .filter(
            GroupUser.group_id == group.id,
            GroupUser.user_id == principal.user_id,
        )
        .first()
        is not None
    )
    if not is_admin(principal.site_role) and not is_member:
        raise Forbidden("Group membership required")

    query = _site_user_query(db, principal.site_id)
    if _is_all_users(group):
        query = query.filter(SiteUser.site_role != "Unlicensed")
    else:
        query = query.join(
            GroupUser, GroupUser.user_id == User.id
        ).filter(GroupUser.group_id == group.id)
    rows = query.order_by(User.username, User.id).all()
    return [_user_row(user, membership) for user, membership in rows]


def set_group_members(
    db: Session,
    principal: Principal,
    group_id: int,
    user_ids: Sequence[int],
) -> None:
    _require_admin(principal)
    group = _get_group(db, principal.site_id, group_id)
    if _is_all_users(group):
        raise Conflict("All Users membership cannot be changed")
    if group.source != "local":
        raise Conflict("Group membership is managed by its authentication source")

    wanted = set(user_ids)
    if wanted:
        found = {
            row[0]
            for row in db.query(SiteUser.user_id)
            .filter(
                SiteUser.site_id == principal.site_id,
                SiteUser.user_id.in_(wanted),
            )
            .all()
        }
        if wanted - found:
            raise BadInput("Every user must belong to this site")

    db.query(GroupUser).filter(GroupUser.group_id == group.id).delete(
        synchronize_session=False
    )
    db.add_all(
        [GroupUser(group_id=group.id, user_id=user_id) for user_id in sorted(wanted)]
    )
    db.flush()
