# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure readers for the stored content of published data sources.

Published data sources can be stored either as a flat connector description or
as a description paired with the importer's raw data source.  These helpers
keep that representation detail out of callers and tolerate incomplete or
malformed revision content.
"""

from typing import Any, Dict, List

from chartlane.metadata.extract_parse import tables_of_relation


__all__ = ["description", "has_extracts", "table_names"]


def description(content: Any) -> Dict[str, Any]:
    """Return the data source description contained in *content*.

    Nested importer content keeps its description under ``datasource``.  A
    non-dict nested value is ignored, in which case the original content dict
    is the flat description.  Non-dict content has no description.
    """
    if not isinstance(content, dict):
        return {}

    nested = content.get("datasource")
    if isinstance(nested, dict):
        return nested
    return content


def _is_extract_marker(value: Any) -> bool:
    """Return whether a string kind or mode names an extract."""
    return isinstance(value, str) and value.casefold() == "extract"


def _importer(content: Any) -> Dict[str, Any]:
    """Return the importer dict, or an empty dict for malformed content."""
    if not isinstance(content, dict):
        return {}
    importer = content.get("importer")
    return importer if isinstance(importer, dict) else {}


def has_extracts(content: Any) -> bool:
    """Return whether any supported description or importer marker is an extract."""
    data = description(content)

    if _is_extract_marker(data.get("kind")) or _is_extract_marker(
        data.get("mode")
    ):
        return True

    extract = data.get("extract")
    if isinstance(extract, dict) and extract.get("enabled") is True:
        return True

    connection = _importer(content).get("connection")
    if not isinstance(connection, dict):
        return False

    return _is_extract_marker(connection.get("kind")) or _is_extract_marker(
        connection.get("mode")
    )


def _ordered_unique(names: Any) -> List[str]:
    """Keep string table names in their original order, removing duplicates."""
    if not isinstance(names, (list, tuple)):
        return []

    result: List[str] = []
    seen = set()
    for name in names:
        if not isinstance(name, str) or not name or name in seen:
            continue
        seen.add(name)
        result.append(name)
    return result


def _relation_names(relation: Any) -> List[str]:
    """Read relation tables without allowing malformed content to escape."""
    try:
        names = tables_of_relation(relation)
    except Exception:
        return []
    return _ordered_unique(names)


def table_names(content: Any) -> List[str]:
    """Return the ordered, unique physical table names used by a source.

    A description table is authoritative and is retained verbatim.  Custom SQL
    is parsed next; if neither is available, the importer relation supplies the
    names.  Missing or malformed values simply produce an empty list.
    """
    data = description(content)

    table = data.get("table")
    if isinstance(table, str) and table:
        return [table]

    custom_sql = data.get("custom_sql")
    if isinstance(custom_sql, str) and custom_sql:
        return _relation_names({"type": "custom_sql", "sql": custom_sql})

    importer = _importer(content)
    if "relation" in importer:
        return _relation_names(importer.get("relation"))

    return []
