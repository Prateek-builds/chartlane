# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Directory and permission helpers for a ChartLane Server client."""

from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import quote

from .server_client import ServerClient


_KINDS = ("workbooks", "datasources")


def _checked_kind(kind: str) -> str:
    if kind not in _KINDS:
        raise ValueError("kind must be 'workbooks' or 'datasources'")
    return kind


def list_groups(client: ServerClient) -> list:
    """Return the groups visible to the signed-in server user."""
    return client._request("GET", "/api/server/groups")


def list_users(client: ServerClient) -> list:
    """Return the users visible to the signed-in server user."""
    return client._request("GET", "/api/server/users")


def put_permissions(
    client: ServerClient,
    kind: str,
    item_id: str,
    rules: Optional[List[Dict[str, Any]]],
) -> Any:
    """Replace an item's explicit permission rules."""
    path = "/api/server/{}/{}/permissions".format(
        _checked_kind(kind), quote(str(item_id), safe="")
    )
    return client._request("PUT", path, json={"rules": rules})


def build_rules(
    preset: str,
    kind: str,
    groups: Iterable[Dict[str, Any]],
    owner_id: Optional[str] = None,
) -> Optional[List[Dict[str, Any]]]:
    """Build permission rules for a publishing preset.

    ``project`` returns None to retain inherited project permissions, while
    ``owner_only`` returns an empty rule list. Ownership itself is enforced by
    the server, so owner_id does not require an additional explicit rule.
    """
    if preset == "project":
        return None
    if preset == "owner_only":
        return []
    if preset != "all_users_view":
        raise ValueError("unknown permission preset: {}".format(preset))

    _checked_kind(kind)
    all_users = next(
        (group for group in groups if group.get("name") == "All Users"), None
    )
    if all_users is None:
        raise ValueError("All Users group not found")

    if kind == "datasources":
        capabilities = {"Read": "allow", "Connect": "allow"}
    else:
        capabilities = {
            "Read": "allow",
            "Filter": "allow",
            "ViewComments": "allow",
        }

    return [
        {
            "granteeType": "group",
            "granteeId": all_users["id"],
            "capabilities": capabilities,
        }
    ]
