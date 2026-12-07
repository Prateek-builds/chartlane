# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Normalise the identity setting stored in connector data source content."""

import copy

from chartlane.server.errors import BadInput


ALLOWED_IDENTITIES = ("none", "impersonate", "initial_sql")
_CONNECTOR_KINDS = ("exasol", "trino", "mysql", "postgres", "duckdb", "fake")


def default_identity(kind: str, connection: dict) -> str:
    """Return the default identity for a connector without validating it."""

    initial_sql = connection.get("initial_sql")
    if (
        kind == "exasol"
        and isinstance(initial_sql, str)
        and bool(initial_sql.strip())
    ):
        return "initial_sql"
    return "none"


def _normalise_connector(description: dict) -> None:
    kind = description["kind"]
    connection = description.get("connection")
    if not isinstance(connection, dict):
        connection = {}
        description["connection"] = connection

    raw_identity = connection.get("identity")
    if not isinstance(raw_identity, str) or not raw_identity.strip():
        identity = default_identity(kind, connection)
    else:
        identity = raw_identity.strip().lower()

    if identity not in ALLOWED_IDENTITIES:
        raise BadInput(
            'Unknown identity "%s" for the %s data source: allowed values are %s'
            % (identity, kind, ", ".join(ALLOWED_IDENTITIES))
        )

    if identity == "impersonate" and kind != "trino":
        raise BadInput(
            'Identity "impersonate" is only available for Trino data sources '
            "(allowed for %s: none, initial_sql)" % kind
        )

    connection["identity"] = identity


def normalise_datasource_content(content: dict) -> dict:
    """Return content with a connector identity normalised (a deep copy; non-connector content is returned as is)."""

    if not isinstance(content, dict):
        return content
    result = content

    description = None
    if result.get("kind") in _CONNECTOR_KINDS:
        description = result
    else:
        datasource = result.get("datasource")
        if (
            isinstance(datasource, dict)
            and datasource.get("kind") in _CONNECTOR_KINDS
        ):
            description = datasource

    if description is None:
        return content

    result = copy.deepcopy(content)
    description = result if description is content else result["datasource"]
    _normalise_connector(description)
    return result


__all__ = [
    "ALLOWED_IDENTITIES",
    "default_identity",
    "normalise_datasource_content",
]
