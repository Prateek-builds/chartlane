# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""LDAP authentication and nested group resolution for the ChartLane server."""
import logging
from collections import deque
from dataclasses import dataclass
from typing import Any, Callable, Deque, Dict, List, Optional, Set, Tuple

import ldap3
from ldap3.utils.conv import escape_filter_chars
from ldap3.utils.dn import escape_rdn, parse_dn

from chartlane.server.auth_providers import ExternalIdentity

logger = logging.getLogger(__name__)

_USER_ATTRIBUTES = ["cn", "displayName", "mail", "memberOf"]
_GROUP_ATTRIBUTES = ["cn", "memberOf"]
_MAX_GROUP_DEPTH = 20
_REJECTED_USERNAME_CHARS = frozenset("*(),=\\")
_MISSING = object()


@dataclass
class LdapSettings:
    uri: str
    user_dn_template: str = ""
    user_base: str = ""
    group_base: str = ""
    bind_dn: str = ""
    bind_password: str = ""
    domain: str = ""
    nested: str = "recursive"

    @classmethod
    def from_server_settings(cls, settings) -> "LdapSettings":
        return cls(
            uri=settings.ldap_uri or "",
            user_dn_template=settings.ldap_user_dn_template or "",
            user_base=settings.ldap_user_base or "",
            group_base=settings.ldap_group_base or "",
            bind_dn=settings.ldap_bind_dn or "",
            bind_password=settings.ldap_bind_password or "",
            domain=settings.ldap_domain or "",
            nested=settings.ldap_nested or "recursive",
        )


def _default_connection_factory(
    uri: str, user_dn: str, password: str
) -> ldap3.Connection:
    server = ldap3.Server(uri, get_info=ldap3.NONE, connect_timeout=5)
    return ldap3.Connection(
        server, user=user_dn, password=password, receive_timeout=10
    )


def _as_text(value: Any) -> str:
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return str(value)


def _valid_username(username: Any) -> bool:
    return (
        isinstance(username, str)
        and bool(username)
        and not any(char in username for char in _REJECTED_USERNAME_CHARS)
    )


def _attribute_values(attributes: Any, name: str) -> List[str]:
    """Return LDAP attribute values as text, accepting scalar or list values."""
    if not attributes or not hasattr(attributes, "keys"):
        return []

    value: Any = _MISSING
    lowered_name = name.lower()
    for key in attributes.keys():
        if _as_text(key).lower() == lowered_name:
            value = attributes[key]
            break

    if value is _MISSING or value is None:
        return []
    if isinstance(value, (list, tuple, set, frozenset)):
        raw_values = value
    else:
        raw_values = [value]
    return [_as_text(item) for item in raw_values if item is not None]


def _first_attribute_value(attributes: Any, name: str) -> Optional[str]:
    values = _attribute_values(attributes, name)
    return values[0] if values else None


def _first_rdn_value(dn: str) -> str:
    try:
        components = parse_dn(dn)
        if components:
            first = components[0]
            if isinstance(first, (tuple, list)) and len(first) >= 2:
                return _as_text(first[1])
    except Exception:
        pass

    first_rdn = dn.split(",", 1)[0]
    if "=" in first_rdn:
        return first_rdn.split("=", 1)[1].strip()
    return dn.strip()


def _search(
    connection: ldap3.Connection,
    search_base: str,
    search_filter: str,
    search_scope: str,
    attributes: List[str],
) -> List[Tuple[str, Dict[str, Any]]]:
    """Run a search and normalize real and mock ldap3 responses."""
    succeeded = connection.search(
        search_base=search_base,
        search_filter=search_filter,
        search_scope=search_scope,
        attributes=attributes,
    )
    if not succeeded:
        return []

    results: List[Tuple[str, Dict[str, Any]]] = []
    response = getattr(connection, "response", None) or []
    for item in response:
        if not isinstance(item, dict):
            continue
        if item.get("type") not in (None, "searchResEntry"):
            continue
        dn = item.get("dn")
        if dn is None:
            continue
        entry_attributes = (
            item.get("attributes") or item.get("raw_attributes") or {}
        )
        results.append((_as_text(dn), entry_attributes))

    if results:
        return results

    # Some connection wrappers expose only the abstraction-layer entries.
    for entry in getattr(connection, "entries", None) or []:
        dn = getattr(entry, "entry_dn", None)
        if dn is None:
            continue
        entry_attributes = getattr(entry, "entry_attributes_as_dict", {}) or {}
        results.append((_as_text(dn), entry_attributes))
    return results


class LdapAuthenticator:
    name = "ldap"

    def __init__(
        self,
        settings: LdapSettings,
        connection_factory: Optional[Callable[[str, str, str], ldap3.Connection]] = None,
    ) -> None:
        self.settings = settings
        self._connection_factory = (
            connection_factory
            if connection_factory is not None
            else _default_connection_factory
        )

    def authenticate(
        self, username: str, password: str
    ) -> Optional[ExternalIdentity]:
        if not _valid_username(username):
            return None

        # An empty LDAP bind password is treated as an anonymous bind by many
        # servers, so it must never be used for password authentication.
        if not isinstance(password, str) or not password:
            return None

        try:
            fallback_attributes: Optional[Dict[str, Any]] = None
            if self.settings.user_dn_template:
                user_dn = self._user_dn(username)
            else:
                found = self._find_user_with_service_account(username)
                if found is None:
                    return None
                user_dn, fallback_attributes = found

            return self._bind_as_user(
                user_dn=user_dn,
                password=password,
                username=username,
                fallback_attributes=fallback_attributes,
            )
        except Exception as exc:
            # Do not include exception text: directory errors can contain bind
            # arguments or other sensitive connection details.
            logger.warning("LDAP authentication failed: %s", type(exc).__name__)
            return None

    def lookup(self, username: str) -> Optional[ExternalIdentity]:
        """Build an identity with the service account and no user password.

        Invalid and unknown users return None. Service connection and bind
        failures propagate so directory sync can distinguish an outage from a
        missing user.
        """
        if not _valid_username(username):
            return None

        fallback_attributes: Optional[Dict[str, Any]] = None
        if self.settings.user_dn_template:
            user_dn = self._user_dn(username)
        elif not self.settings.user_base:
            return None

        connection: Optional[ldap3.Connection] = None
        try:
            connection = self._connection_factory(
                self.settings.uri,
                self.settings.bind_dn,
                self.settings.bind_password,
            )
            if not connection.bind():
                raise RuntimeError("LDAP service account bind failed")

            if not self.settings.user_dn_template:
                found = self._find_user(connection, username)
                if found is None:
                    return None
                user_dn, fallback_attributes = found

            return self._identity_from_directory(
                connection, user_dn, username, fallback_attributes
            )
        finally:
            if connection is not None:
                connection.unbind()

    def _user_dn(self, username: str) -> str:
        escaped_username = escape_rdn(username)
        return self.settings.user_dn_template.format(username=escaped_username)

    def _find_user(
        self, connection: ldap3.Connection, username: str
    ) -> Optional[Tuple[str, Dict[str, Any]]]:
        if not self.settings.user_base:
            return None

        escaped_username = escape_filter_chars(username)
        search_filter = (
            "(|(uid={0})(sAMAccountName={0})(userPrincipalName={0}))"
        ).format(escaped_username)
        entries = _search(
            connection,
            self.settings.user_base,
            search_filter,
            ldap3.SUBTREE,
            _USER_ATTRIBUTES,
        )
        return entries[0] if len(entries) == 1 else None

    def _find_user_with_service_account(
        self, username: str
    ) -> Optional[Tuple[str, Dict[str, Any]]]:
        if not self.settings.user_base:
            return None

        connection: Optional[ldap3.Connection] = None
        try:
            connection = self._connection_factory(
                self.settings.uri,
                self.settings.bind_dn,
                self.settings.bind_password,
            )
            if not connection.bind():
                return None
            return self._find_user(connection, username)
        finally:
            if connection is not None:
                connection.unbind()

    def _identity_from_directory(
        self,
        connection: ldap3.Connection,
        user_dn: str,
        username: str,
        fallback_attributes: Optional[Dict[str, Any]],
    ) -> Optional[ExternalIdentity]:
        """Read user attributes and resolve groups on an established connection."""
        entries = _search(
            connection, user_dn, "(objectClass=*)", ldap3.BASE, _USER_ATTRIBUTES
        )
        if entries:
            attributes = entries[0][1]
        elif fallback_attributes is not None:
            attributes = fallback_attributes
        else:
            # This also protects against directories or mocks that accept a
            # bind for a DN which does not actually exist.
            return None

        full_name = (
            _first_attribute_value(attributes, "displayName")
            or _first_attribute_value(attributes, "cn")
            or username
        )
        email = _first_attribute_value(attributes, "mail") or None

        if (self.settings.nested or "").lower() == "matching_rule":
            group_names = self._matching_rule_groups(connection, user_dn)
        else:
            group_names = self._recursive_groups(connection, user_dn, attributes)

        return ExternalIdentity(
            username=username,
            full_name=full_name,
            email=email,
            domain=self.settings.domain,
            groups=frozenset(group_names),
            provider="ldap",
        )

    def _bind_as_user(
        self,
        user_dn: str,
        password: str,
        username: str,
        fallback_attributes: Optional[Dict[str, Any]],
    ) -> Optional[ExternalIdentity]:
        connection: Optional[ldap3.Connection] = None
        try:
            connection = self._connection_factory(
                self.settings.uri, user_dn, password
            )
            if not connection.bind():
                return None
            return self._identity_from_directory(
                connection, user_dn, username, fallback_attributes
            )
        finally:
            if connection is not None:
                connection.unbind()

    def _member_search(
        self, connection: ldap3.Connection, member_dn: str
    ) -> List[Tuple[str, Dict[str, Any]]]:
        if not self.settings.group_base:
            return []
        search_filter = "(member={})".format(escape_filter_chars(member_dn))
        return _search(
            connection,
            self.settings.group_base,
            search_filter,
            ldap3.SUBTREE,
            _GROUP_ATTRIBUTES,
        )

    def _recursive_groups(
        self,
        connection: ldap3.Connection,
        user_dn: str,
        user_attributes: Dict[str, Any],
    ) -> Set[str]:
        """Flatten memberOf and member links with cycle-safe BFS."""
        queue: Deque[Tuple[str, int]] = deque()
        visited: Set[str] = set()
        group_names: Set[str] = set()

        def enqueue(dn: str, depth: int) -> None:
            if not dn or depth > _MAX_GROUP_DEPTH:
                return
            clean_dn = dn.strip()
            if not clean_dn:
                return
            key = clean_dn.lower()
            if key in visited:
                return
            visited.add(key)
            queue.append((clean_dn, depth))

        for group_dn in _attribute_values(user_attributes, "memberOf"):
            enqueue(group_dn, 0)
        for group_dn, _ in self._member_search(connection, user_dn):
            enqueue(group_dn, 0)

        while queue:
            group_dn, depth = queue.popleft()
            entries = _search(
                connection,
                group_dn,
                "(objectClass=*)",
                ldap3.BASE,
                _GROUP_ATTRIBUTES,
            )
            attributes = entries[0][1] if entries else {}
            group_name = (
                _first_attribute_value(attributes, "cn")
                or _first_rdn_value(group_dn)
            )
            if group_name:
                group_names.add(group_name)

            if depth >= _MAX_GROUP_DEPTH:
                continue
            for parent_dn in _attribute_values(attributes, "memberOf"):
                enqueue(parent_dn, depth + 1)
            for parent_dn, _ in self._member_search(connection, group_dn):
                enqueue(parent_dn, depth + 1)

        return group_names

    def _matching_rule_groups(
        self, connection: ldap3.Connection, user_dn: str
    ) -> Set[str]:
        if not self.settings.group_base:
            return set()

        search_filter = "(member:1.2.840.113556.1.4.1941:={})".format(
            escape_filter_chars(user_dn)
        )
        entries = _search(
            connection,
            self.settings.group_base,
            search_filter,
            ldap3.SUBTREE,
            ["cn"],
        )

        group_names: Set[str] = set()
        for group_dn, attributes in entries:
            group_name = (
                _first_attribute_value(attributes, "cn")
                or _first_rdn_value(group_dn)
            )
            if group_name:
                group_names.add(group_name)
        return group_names
