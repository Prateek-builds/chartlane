# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Provision external identities as ChartLane users and build viewer identities."""
from typing import Dict, Set

from chartlane.identity import ViewerContext
from chartlane.server import models as m
from chartlane.server.access import ALL_USERS, ensure_all_users_group
from chartlane.server.capabilities import SITE_ROLES


def _is_higher_role(candidate: str, current: str) -> bool:
    """Return whether candidate outranks current, with Unlicensed lowest."""
    if candidate not in SITE_ROLES or candidate == "Unlicensed":
        return False
    if current == "Unlicensed":
        return True
    if current not in SITE_ROLES:
        return False
    return SITE_ROLES.index(candidate) < SITE_ROLES.index(current)


def sync_identity(db, identity, site_id: int, settings) -> m.User:
    """Synchronise an external identity, its site role and external groups.

    Changes are flushed so callers can use the resulting identifiers, but the
    transaction is left for the caller to commit.
    """
    domain = identity.domain or "ldap"

    user = (
        db.query(m.User)
        .filter_by(username=identity.username, domain=domain)
        .one_or_none()
    )
    if user is None:
        user = m.User(
            username=identity.username,
            domain=domain,
            display_name=identity.full_name,
            email=identity.email,
            auth_source=identity.provider,
        )
        db.add(user)
        db.flush()

    user.display_name = identity.full_name
    user.email = identity.email

    site_user = (
        db.query(m.SiteUser)
        .filter_by(site_id=site_id, user_id=user.id)
        .one_or_none()
    )
    if site_user is None:
        site_user = m.SiteUser(
            site_id=site_id,
            user_id=user.id,
            site_role=identity.default_role or settings.ldap_default_role,
        )
        db.add(site_user)
        db.flush()

    desired_groups: Dict[int, m.Group] = {}
    for name in sorted(set(identity.groups)):
        group = (
            db.query(m.Group)
            .filter_by(
                site_id=site_id,
                name=name,
                domain=domain,
            )
            .one_or_none()
        )
        if group is not None and group.source == "local":
            continue
        if group is None:
            if not settings.ldap_auto_create_groups:
                continue
            group = m.Group(
                site_id=site_id,
                name=name,
                domain=domain,
                source=identity.provider,
            )
            db.add(group)
            db.flush()
        desired_groups[group.id] = group

    memberships = (
        db.query(m.GroupUser)
        .join(m.Group, m.GroupUser.group_id == m.Group.id)
        .filter(
            m.GroupUser.user_id == user.id,
            m.Group.site_id == site_id,
            m.Group.domain == domain,
            m.Group.source != "local",
        )
        .all()
    )

    existing_group_ids: Set[int] = set()
    for membership in memberships:
        if membership.group_id in desired_groups:
            existing_group_ids.add(membership.group_id)
        else:
            db.delete(membership)

    for group_id in desired_groups:
        if group_id not in existing_group_ids:
            db.add(m.GroupUser(group_id=group_id, user_id=user.id))

    for group in desired_groups.values():
        minimum_role = group.minimum_site_role
        if minimum_role and _is_higher_role(minimum_role, site_user.site_role):
            site_user.site_role = minimum_role

    db.flush()
    return user


def build_viewer_context(db, user: m.User, site_id: int) -> ViewerContext:
    """Build the query-service identity for a user on one site."""
    site = db.query(m.Site).filter_by(id=site_id).one()
    ensure_all_users_group(db, site_id)

    rows = (
        db.query(m.Group.name)
        .join(m.GroupUser, m.GroupUser.group_id == m.Group.id)
        .filter(
            m.GroupUser.user_id == user.id,
            m.Group.site_id == site_id,
        )
        .all()
    )
    group_names = {name for (name,) in rows}
    group_names.add(ALL_USERS)

    return ViewerContext(
        username=user.username,
        full_name=user.display_name,
        domain=user.domain,
        groups=frozenset(group_names),
        site=site.content_url,
        email=user.email,
    )
