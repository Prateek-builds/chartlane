# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Friendly, credential-safe messages for connector failures."""

import re
from typing import Iterable


_LABELS = {
    "exasol": "Exasol",
    "trino": "Trino",
    "mysql": "MySQL",
    "postgres": "PostgreSQL",
    "duckdb": "DuckDB file",
}
_CONNECT_MARKERS = (
    "refused",
    "unreachable",
    "no route",
    "name or service not known",
    "getaddrinfo",
    "timed out while connecting",
    "connection reset",
    "connectionreset",
    "cannot assign",
)
_AUTH_MARKERS = (
    "password",
    "authentication failed",
    "access denied",
    "invalid credentials",
    "401",
)
_PERMISSION_MARKERS = (
    "permission denied",
    "not authorized",
    "access denied for user",
)
_DATABASE_MISSING_RE = re.compile(
    r"\bdatabase\b.*\bdoes\s+not\s+exist\b", re.DOTALL
)
_CATALOG_MISSING_RE = re.compile(
    r"\bcatalog\b.*\bnot\s+found\b", re.DOTALL
)


def _server_target(label: str, host: str) -> str:
    if host:
        return 'the %s server "%s"' % (label, host)
    return "the server"


def friendly_error(
    exc: BaseException,
    kind: str = "",
    host: str = "",
    database: str = "",
    secrets: Iterable[str] = (),
) -> str:
    """Translate a connector exception into a safe, actionable message."""

    # Imported lazily to keep connector error handling free of import cycles.
    from chartlane.connectors.connect_common import clean_error

    kind_text = str(kind or "")
    host_text = str(host or "")
    database_text = str(database or "")
    label = _LABELS.get(kind_text.lower(), kind_text)

    try:
        original = str(exc)
    except Exception:
        original = exc.__class__.__name__
    searchable = (original + " " + exc.__class__.__name__).lower()
    detail = clean_error(exc, secrets=secrets)
    target = _server_target(label, host_text)

    if any(marker in searchable for marker in _CONNECT_MARKERS):
        summary = (
            "Unable to connect to %s. Check that the server is running and "
            "that you have access privileges to the requested database."
            % target
        )
    elif any(marker in searchable for marker in _AUTH_MARKERS):
        # Lead with the credential-specific explanation while retaining the
        # server context when it is available.
        summary = (
            "The user name or password is incorrect. Unable to connect to %s."
            % target
        )
    elif (
        _DATABASE_MISSING_RE.search(searchable)
        or "unknown database" in searchable
        or _CATALOG_MISSING_RE.search(searchable)
        or "no such file" in searchable
    ):
        summary = (
            'The %s database "%s" could not be found. Check the database '
            "name and that you have access privileges to it."
            % (label, database_text)
        )
    elif any(marker in searchable for marker in _PERMISSION_MARKERS):
        summary = (
            "You do not have permission to use this data. Check your access "
            "privileges on the %s server." % label
        )
    elif "timeout" in searchable or "timed out" in searchable:
        summary = "%s did not respond in time." % (
            target[:1].upper() + target[1:]
        )
    else:
        return "%s error: %s" % (label, detail)

    return summary + "\nDetailed Error Message: " + detail


__all__ = ["friendly_error"]
