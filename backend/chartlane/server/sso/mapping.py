# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Map SAML and OpenID Connect attributes to ChartLane external identities."""

from chartlane.server.auth_providers import ExternalIdentity
from chartlane.server.capabilities import SITE_ROLES
from chartlane.server.sso import SsoError


def build_identity(
    provider: str,
    cfg: dict,
    username,
    full_name,
    email,
    groups,
    settings,
) -> ExternalIdentity:
    """Build an identity from provider claims using the SSO mapping settings."""
    username = "" if username is None else str(username).strip()
    if not username:
        raise SsoError("no_username")

    if groups is None:
        group_values = []
    elif isinstance(groups, str):
        group_values = [groups]
    else:
        group_values = groups

    cleaned_groups = set()
    for group in group_values:
        if group is None:
            continue
        name = str(group).strip()
        if name:
            cleaned_groups.add(name)

    domain = (
        cfg.get("domain")
        or getattr(settings, "ldap_domain", None)
        or "ldap"
    )
    default_role = cfg.get("defaultRole") or "Viewer"
    if default_role not in SITE_ROLES:
        default_role = "Viewer"

    return ExternalIdentity(
        username=username,
        full_name=full_name or username,
        email=email,
        domain=domain,
        groups=frozenset(cleaned_groups),
        provider=provider,
        default_role=default_role,
    )
