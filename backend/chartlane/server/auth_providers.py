# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""External authentication provider interfaces and registry."""
from dataclasses import dataclass
from typing import List, Optional, Protocol


@dataclass(frozen=True)
class ExternalIdentity:
    username: str
    full_name: str
    email: Optional[str]
    domain: str
    groups: frozenset
    provider: str
    default_role: Optional[str] = None


class AuthProvider(Protocol):
    name: str

    def authenticate(
        self, username: str, password: str
    ) -> Optional[ExternalIdentity]:
        ...


def build_providers(settings) -> List[AuthProvider]:
    if "ldap" not in settings.auth_providers:
        return []

    from chartlane.server.auth_ldap import LdapAuthenticator, LdapSettings

    ldap_settings = LdapSettings.from_server_settings(settings)
    return [LdapAuthenticator(ldap_settings)]
