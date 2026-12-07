# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Complete live connection details without copying Tableau credentials."""
from copy import deepcopy
from typing import Any, Dict, List

from .tableau_rest import TableauError

_REMOTE_KINDS = frozenset(("exasol", "trino", "mysql", "postgres"))


def _connections(tableau: Any, datasource_id: str) -> List[Dict[str, Any]]:
    getter = getattr(tableau, "datasource_connections", None)
    if callable(getter):
        return getter(datasource_id)

    # Compatibility with clients that predate the normalized convenience method.
    path = tableau._site("datasources/%s/connections" % datasource_id)
    data = tableau._json(path)
    container = data.get("connections") or {}
    rows = container.get("connection") if isinstance(container, dict) else container
    if isinstance(rows, dict):
        return [rows]
    if isinstance(rows, list):
        return rows
    return []


def complete_description(
    tableau: Any, tableau_ds_id: str, description: Dict[str, Any]
) -> Dict[str, Any]:
    """Return a copy with a missing host, and possibly port, filled from Tableau."""
    result = deepcopy(description)
    if result.get("kind") not in _REMOTE_KINDS:
        return result

    connection = result.get("connection")
    if not isinstance(connection, dict) or connection.get("host"):
        return result

    try:
        connections = _connections(tableau, tableau_ds_id)
    except TableauError:
        return result

    if not connections:
        return result
    first = connections[0]
    if not isinstance(first, dict):
        return result

    connection["host"] = first.get("serverAddress") or ""
    if not connection.get("port") and first.get("serverPort"):
        connection["port"] = int(first["serverPort"])
    return result
