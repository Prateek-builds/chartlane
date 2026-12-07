# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Rebind file-only and static-extract data sources to a published source."""
from typing import Any, Dict, List, Optional


_FILE_CLASSES = frozenset(
    ("excel-direct", "textscan", "textclean", "hyper", "dataengine")
)
_ORIGIN_CLASSES = frozenset(("exasol", "trino", "mysql", "postgres"))
_REBIND_CODES = frozenset(
    (
        "connection_unsupported",
        "extract_no_origin",
        "tde_not_supported",
        "hyper_unavailable",
        "extract_file_missing",
    )
)


def _rebind_class(datasource: Dict[str, Any]) -> Optional[str]:
    """Return the connection class when the datasource cannot be used as-is."""
    connection = datasource.get("connection")
    if not isinstance(connection, dict):
        return None

    kind = str(connection.get("kind") or "").lower()
    conn_class = str(connection.get("class") or "").lower()

    if kind == "other" and conn_class in _FILE_CLASSES:
        return conn_class
    if kind == "extract" and conn_class not in _ORIGIN_CLASSES:
        # The importer gives extracts with a live origin their origin's kind,
        # so kind=extract denotes a static snapshot.
        return conn_class or "extract"
    return None


def apply_rebind(
    workbook: Dict[str, Any],
    entries: List[Dict[str, Any]],
    rebind: Optional[Dict[str, Any]],
) -> List[str]:
    """Link unusable data sources to ``rebind`` and downgrade their findings.

    Matching report entries are mutated in place. Supported live connections,
    published connections, and extracts that retained a live origin are not
    changed. The returned names follow workbook datasource order.
    """
    if not rebind:
        return []

    rebound: List[str] = []
    datasources = workbook.get("datasources") or []
    for datasource in datasources:
        if not isinstance(datasource, dict):
            continue
        conn_class = _rebind_class(datasource)
        if conn_class is None:
            continue

        name = str(datasource.get("name") or "")
        datasource["published"] = {
            "id": rebind["id"],
            "name": rebind["name"],
        }
        rebound.append(name)

        for entry in entries:
            if (
                entry.get("kind") == "datasource"
                and entry.get("name") == datasource.get("name")
                and entry.get("code") in _REBIND_CODES
            ):
                old_message = entry.get("message") or ""
                entry["status"] = "amber"
                entry["code"] = "datasource_rebound"
                entry["message"] = (
                    "%s Rebound to the published data source %s: "
                    "the file/extract connection (%s) is replaced by it"
                    % (old_message, rebind["name"], conn_class)
                )

    return rebound
