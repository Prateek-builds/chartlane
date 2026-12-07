# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Synchronise LDAP-backed users and group memberships for one site."""
from typing import Dict, List, Optional, Set, Tuple

from sqlalchemy.orm import Session

from chartlane.jobs.handlers import PermanentFailure, register
from chartlane.jobs.models import JobRow
from chartlane.server import auth_providers, models as m, provisioning
from chartlane.server.auth_providers import ExternalIdentity
from chartlane.server.config import get_settings


def _ldap_memberships(
    db: Session,
    user_id: int,
    site_id: int,
) -> List[m.GroupUser]:
    """Return a user's memberships in LDAP-source groups of one site."""
    return (
        db.query(m.GroupUser)
        .join(m.Group, m.GroupUser.group_id == m.Group.id)
        .filter(
            m.GroupUser.user_id == user_id,
            m.Group.site_id == site_id,
            m.Group.source == "ldap",
        )
        .all()
    )


def _ldap_group_ids(db: Session, user_id: int, site_id: int) -> Set[int]:
    return {
        membership.group_id
        for membership in _ldap_memberships(db, user_id, site_id)
    }


@register("ldap_sync")
def ldap_sync(db: Session, job: JobRow) -> Dict[str, int]:
    """Apply directory state to a site's LDAP users without committing."""
    settings = get_settings()
    providers = auth_providers.build_providers(settings)
    provider = None
    for candidate in providers:
        if callable(getattr(candidate, "lookup", None)):
            provider = candidate
            break
    if provider is None:
        raise PermanentFailure("no LDAP provider is configured")

    payload = job.payload or {}
    site_id = payload.get("siteId")
    if site_id is None:
        site_id = job.site_id
    if site_id is None:
        raise PermanentFailure("ldap_sync requires a site id")

    users = (
        db.query(m.User)
        .join(m.SiteUser, m.SiteUser.user_id == m.User.id)
        .filter(
            m.SiteUser.site_id == site_id,
            m.User.auth_source == "ldap",
        )
        .order_by(m.User.id)
        .all()
    )

    # Finish every directory lookup before changing anything. If the directory
    # becomes unavailable part way through, the exception therefore cannot
    # leave behind a partially deactivated site.
    lookups: List[Tuple[m.User, Optional[ExternalIdentity]]] = []
    for user in users:
        lookups.append((user, provider.lookup(user.username)))

    result = {"checked": len(users), "updated": 0, "deactivated": 0}
    for user, identity in lookups:
        if identity is None:
            user.active = False
            for membership in _ldap_memberships(db, user.id, site_id):
                db.delete(membership)
            result["deactivated"] += 1
            continue

        before = _ldap_group_ids(db, user.id, site_id)
        user.active = True
        provisioning.sync_identity(db, identity, site_id, settings)
        after = _ldap_group_ids(db, user.id, site_id)
        if before != after:
            result["updated"] += 1

    db.flush()
    return result
