# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Publish an imported workbook's data sources and record registration issues."""

from typing import Any, Callable, Dict, List

from chartlane.importer.dsmap import to_engine_description


_CREDENTIALS_MESSAGE = (
    "connection details were kept without secrets; an administrator must add "
    "the credentials"
)


def _calcs_for(workbook: Dict[str, Any], datasource_name: str) -> Any:
    """Select workbook-level calculations belonging to one data source."""
    calcs = workbook.get("calcs") or []
    if isinstance(calcs, dict):
        return calcs.get(datasource_name) or []
    return [
        calc
        for calc in calcs
        if isinstance(calc, dict) and calc.get("datasource") == datasource_name
    ]


def _failure(name: str, exc: Exception) -> dict:
    return {
        "kind": "datasource",
        "name": name,
        "status": "amber",
        "code": "datasource_not_registered",
        "message": str(exc),
    }


def register_data_sources(
    workbook: Dict[str, Any],
    publish: Callable[[str, Dict[str, Any], str], Any],
    store_parquet: Callable[[Any, Any], Any],
    name_prefix: str = "",
) -> List[dict]:
    """Register every unpublished data source, continuing after item failures."""
    entries: List[dict] = []
    parameters = workbook.get("parameters") or []

    for ds in workbook.get("datasources") or []:
        if not isinstance(ds, dict):
            continue

        published = ds.get("published")
        if isinstance(published, dict) and isinstance(published.get("id"), int):
            continue

        name = ds.get("name") or ""
        connection = ds.get("connection") or {}
        kind = connection.get("kind")
        extract = ds.get("extract") or {}
        parquet = extract.get("parquet")

        try:
            if kind == "extract" and parquet:
                description = {
                    "name": name,
                    "kind": "extract",
                    "extract": {"enabled": True, "mode": "full"},
                }
            else:
                # An extract with a retained origin uses the origin description;
                # dsmap includes the extract refresh settings in that description.
                description = to_engine_description(
                    ds, _calcs_for(workbook, name), parameters
                )
        except ValueError as exc:
            entries.append(_failure(name, exc))
            continue

        connection_type = description["kind"]
        content = {"datasource": description, "importer": ds}

        try:
            ds_id = publish(name_prefix + name, content, connection_type)
            if parquet:
                store_parquet(ds_id, parquet)
        except Exception as exc:
            entries.append(_failure(name, exc))
            continue

        ds["published"] = {"id": ds_id, "name": name}

        if connection_type != "extract":
            entries.append(
                {
                    "kind": "datasource",
                    "name": name,
                    "status": "amber",
                    "code": "credentials_needed",
                    "message": _CREDENTIALS_MESSAGE,
                }
            )

    return entries
