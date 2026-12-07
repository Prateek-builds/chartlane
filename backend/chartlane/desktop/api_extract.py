# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Routes for inspecting, creating, and refreshing local data extracts."""

from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from chartlane.data import store
from chartlane.data.store_registry import _read_registry
from chartlane.desktop.state import get_state


router = APIRouter()


class CreateExtractRequest(BaseModel):
    datasourceId: str
    name: Optional[str] = None


class RefreshAllRequest(BaseModel):
    ids: Optional[List[str]] = None


def _source_type(record: Dict[str, Any]) -> str:
    source = record.get("source")
    if not isinstance(source, dict):
        return "unknown"
    kind = source.get("type")
    if kind == "connection":
        return "connection"
    if kind in ("upload", "file"):
        return "file"
    return "unknown"


def _row_count(record: Dict[str, Any]) -> int:
    try:
        return int(record.get("rows") or 0)
    except (TypeError, ValueError):
        return 0


def _last_refreshed(record: Dict[str, Any]) -> Optional[str]:
    value = record.get("lastRefreshed")
    if value is None:
        value = record.get("last_refreshed")
    return value if isinstance(value, str) and value else None


def _find_record(
    records: List[Dict[str, Any]], datasource_id: str
) -> Optional[Dict[str, Any]]:
    for record in records:
        if record.get("id") == datasource_id:
            return record
    return None


@router.get("/extract/list")
def list_extracts() -> List[Dict[str, Any]]:
    """Describe every registered datasource without exposing its source."""
    result = []
    for record in _read_registry():
        source_type = _source_type(record)
        result.append(
            {
                "id": record.get("id"),
                "name": record.get("name"),
                "kind": record.get("kind"),
                "rows": _row_count(record),
                "sourceType": source_type,
                "canRefreshOffline": source_type == "file",
                "lastRefreshed": _last_refreshed(record),
            }
        )
    return result


@router.post("/extract/create")
def create_extract(body: CreateExtractRequest) -> Any:
    """Copy a live connection into a new Parquet-backed datasource."""
    state = get_state()
    if state.offline:
        raise HTTPException(status_code=503, detail="offline")

    record = _find_record(_read_registry(), body.datasourceId)
    if record is None:
        raise HTTPException(status_code=404, detail="datasource not found")

    source = record.get("source")
    if (
        record.get("kind") != "live"
        or not isinstance(source, dict)
        or source.get("type") != "connection"
    ):
        raise HTTPException(
            status_code=400,
            detail="only a live connection can be converted to an extract",
        )

    try:
        return store.add_connection(
            source.get("kind"),
            source.get("url"),
            table=source.get("table"),
            sql=source.get("sql"),
            mode="extract",
            name=body.name,
        )
    except Exception:
        # Connection exceptions can contain URLs or credential material.
        raise HTTPException(
            status_code=400, detail="extract creation failed"
        ) from None


@router.post("/extract/refresh-all")
def refresh_all(
    body: Optional[RefreshAllRequest] = None,
) -> Dict[str, List[Dict[str, Any]]]:
    """Refresh independent datasources, retaining a result for every failure."""
    state = get_state()
    records = _read_registry()
    ids = body.ids if body is not None else None

    selected: List[Tuple[str, Optional[Dict[str, Any]]]]
    if ids is None:
        selected = [
            (record["id"], record)
            for record in records
            if record.get("kind") == "extract" and record.get("id") is not None
        ]
    else:
        selected = [
            (datasource_id, _find_record(records, datasource_id))
            for datasource_id in ids
        ]

    results: List[Dict[str, Any]] = []
    for datasource_id, record in selected:
        if record is None:
            results.append(
                {
                    "id": datasource_id,
                    "status": "error",
                    "message": "datasource not found",
                }
            )
            continue

        if state.offline and _source_type(record) == "connection":
            results.append(
                {
                    "id": datasource_id,
                    "status": "skipped-offline",
                    "message": "offline",
                }
            )
            continue

        try:
            store.refresh(datasource_id)
        except KeyError:
            results.append(
                {
                    "id": datasource_id,
                    "status": "error",
                    "message": "datasource not found",
                }
            )
        except Exception:
            # Do not return arbitrary backend exception text, which may contain
            # connection details. Continue refreshing the remaining sources.
            results.append(
                {
                    "id": datasource_id,
                    "status": "error",
                    "message": "extract refresh failed",
                }
            )
        else:
            results.append(
                {"id": datasource_id, "status": "ok", "message": None}
            )

    return {"results": results}
