# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Service-level workbook export, including extract-store resolution."""

import copy
from typing import Any, Dict, List, Optional, Tuple

from chartlane.jobs import stores

from .twb import export_twb, export_twbx


def export_workbook_bytes(
    content: Dict[str, Any], fmt: str, name: Optional[str] = None
) -> Tuple[bytes, List[Dict[str, Any]]]:
    """Export a ChartLane workbook without mutating the supplied content.

    Extract paths are resolved on the private copy so that the TWBX exporter
    can convert available Parquet data back to Hyper. Missing extracts are
    reported after the entries produced by the exporter itself.
    """
    workbook = copy.deepcopy(content)
    if fmt not in ("twb", "twbx"):
        raise ValueError("fmt must be 'twb' or 'twbx'")

    entries: List[Dict[str, Any]] = []
    store = None

    for datasource in workbook.get("datasources") or []:
        if not isinstance(datasource, dict):
            continue
        extract = datasource.get("extract")
        if not isinstance(extract, dict) or "storeKey" not in extract:
            continue

        if store is None:
            store = stores.get_extract_store()
        store_key = extract["storeKey"]

        if store.exists(store_key):
            extract["parquet"] = store.path(store_key)
        else:
            entries.append(
                {
                    "kind": "extract",
                    "name": datasource.get("name"),
                    "status": "amber",
                    "code": "extract_not_in_store",
                    "message": (
                        "the extract has not been refreshed yet; the exported "
                        "workbook has no extract data"
                    ),
                }
            )

    if fmt == "twb":
        data, report = export_twb(workbook)
    else:
        data, report = export_twbx(workbook, name=name)

    return data, list(report) + entries
