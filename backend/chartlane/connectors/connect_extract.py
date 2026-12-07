# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Extract refresh and status endpoints for connected data sources."""

import os
import re
from typing import Any, Dict, Iterable, List, Optional, Set
from urllib.parse import quote, quote_plus

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from chartlane.api.data import get_caller
from chartlane.api.server_guard import CREATOR_ROLES, Caller, require_role
from chartlane.connectors.connect_common import (
    ConnectionIn,
    connector_for,
    relation_for,
    spec_from,
)
from chartlane.connectors.secrets import resolve_secret
from chartlane.extracts.files import append_from_file, refresh_from_file
from chartlane.extracts.options import extract_sql
from chartlane.extracts.refresh import refresh_extract
from chartlane.extracts.store import ExtractStore, RunRecord


router = APIRouter()
ExtractOptions = Dict[str, Any]
_MAX_FILE_BYTES = 200 * 1024 * 1024


class ExtractRequest(BaseModel):
    datasource: Dict[str, Any]
    mode: str = "full"
    key: str = ""
    options: Optional[ExtractOptions] = None


_QUOTED_PASSWORD = re.compile(
    r"(?i)([\"']?password[\"']?\s*[:=]\s*)([\"'])(.*?)\2"
)
_UNQUOTED_PASSWORD = re.compile(
    r"(?i)([\"']?password[\"']?\s*[:=]\s*)(?!['\"])([^\s,;]+)"
)
_URI_PASSWORD = re.compile(r"(?i)(://[^/\s:@]+:)([^@/\s]+)(@)")


def _clean_text(message: Any, passwords: Iterable[str] = ()) -> str:
    """Remove known credentials and common password representations."""
    text = "" if message is None else str(message)
    for password in passwords:
        if not password:
            continue
        variants = {
            password,
            quote(password, safe=""),
            quote_plus(password),
        }
        for variant in variants:
            if variant:
                text = text.replace(variant, "***")

    text = _QUOTED_PASSWORD.sub(
        lambda match: match.group(1) + match.group(2) + "***" + match.group(2),
        text,
    )
    text = _UNQUOTED_PASSWORD.sub(r"\1***", text)
    text = _URI_PASSWORD.sub(r"\1***\3", text)
    return text


def _clean_error(error: Exception, passwords: Iterable[str] = ()) -> str:
    if isinstance(error, HTTPException):
        message = str(error.detail)
    else:
        message = str(error) or error.__class__.__name__
    return _clean_text(message, passwords)


class _RedactingExtractStore(ExtractStore):
    """Ensure refresh errors are sanitized before they reach the run log."""

    def __init__(self, root: str, passwords: Iterable[str] = ()):
        super().__init__(root)
        self._passwords = tuple(passwords)

    def add_run(self, record: RunRecord) -> None:
        if record.error:
            record.error = _clean_text(record.error, self._passwords)
        super().add_run(record)


def _extract_store(passwords: Iterable[str] = ()) -> ExtractStore:
    """The same store the query path reads (CHARTLANE_EXTRACT_DIR, else $CHARTLANE_HOME/extracts/store): extracts made here are used."""
    from chartlane.jobs import stores

    return _RedactingExtractStore(stores.extract_root(), passwords)


def _connection_from_datasource(
    datasource: Dict[str, Any], kind: str
) -> ConnectionIn:
    raw = datasource.get("connection")
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValueError("datasource connection must be an object")

    options = raw.get("options")
    if options is None:
        options = {}
    if not isinstance(options, dict):
        raise ValueError("datasource connection options must be an object")

    return ConnectionIn(
        kind=kind,
        host=raw.get("host") or "",
        port=raw.get("port") or 0,
        database=raw.get("database") or "",
        schema=raw.get("schema") or "",
        user=raw.get("user") or "",
        password=raw.get("password") or "",
        secretRef=raw.get("secret_ref") or "",
        identity=raw.get("identity") or "none",
        initialSql=raw.get("initial_sql") or "",
        options=dict(options),
    )


def _parameters_from_datasource(
    datasource: Dict[str, Any]
) -> Dict[str, Any]:
    raw = datasource.get("parameters")
    if raw is None:
        raw = []
    if not isinstance(raw, list):
        raise ValueError("parameters must be a list of objects")

    parameters: Dict[str, Any] = {}
    for parameter in raw:
        if not isinstance(parameter, dict):
            raise ValueError("parameters must be a list of objects")
        name = parameter.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError("each parameter needs a name")
        parameters[name] = parameter.get("value")
    return parameters


def _password_values(connection: ConnectionIn) -> List[str]:
    """Collect credentials solely so error messages can be sanitized."""
    values: Set[str] = set()
    if connection.password:
        values.add(str(connection.password))

    for name, value in (connection.options or {}).items():
        if str(name).lower() in ("password", "passwd", "pwd") and value:
            values.add(str(value))

    if connection.secretRef:
        try:
            secret = resolve_secret(connection.secretRef)
        except Exception:
            secret = None
        if isinstance(secret, dict):
            for name in ("password", "passwd", "pwd"):
                value = secret.get(name)
                if value:
                    values.add(str(value))

    return sorted(values, key=len, reverse=True)


def _iso_time(value: Any) -> str:
    """The run's finish time as an ISO UTC string (the store keeps an epoch float, or a datetime)."""
    if value is None or value == "":
        return ""
    if hasattr(value, "isoformat"):
        return value.isoformat()
    try:
        from datetime import datetime, timezone

        return datetime.fromtimestamp(float(value), timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError, OSError):
        return str(value)


def _run_out(
    record: RunRecord, passwords: Iterable[str] = ()
) -> Dict[str, Any]:
    error = None
    if record.error:
        error = _clean_text(record.error, passwords)
    return {
        "status": record.status,
        "rows": int(record.rows),
        "rowsAdded": int(record.rows_added),
        "mode": record.mode,
        "seconds": float(record.seconds),
        "error": error,
        "finished": _iso_time(getattr(record, "finished", "")),
    }


def _close_connector(connector: Any) -> None:
    if connector is None:
        return
    close = getattr(connector, "close", None)
    if callable(close):
        try:
            close()
        except Exception:
            # A close failure must not replace the completed refresh result or
            # expose connection details in an HTTP response.
            pass


@router.post("/extract")
def run_extract(
    request: ExtractRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")

    mode = request.mode
    if mode not in ("full", "incremental"):
        raise HTTPException(
            status_code=400, detail="mode must be full or incremental"
        )
    key = request.key.strip()
    if mode == "incremental" and not key:
        raise HTTPException(
            status_code=400, detail="incremental refresh needs a key"
        )

    datasource = request.datasource
    ds_id = datasource.get("id")
    if not isinstance(ds_id, str) or not ds_id.strip():
        raise HTTPException(status_code=400, detail="datasource id is required")
    ds_id = ds_id.strip()

    kind = datasource.get("kind")
    if not isinstance(kind, str) or not kind.strip():
        raise HTTPException(
            status_code=400, detail="datasource kind is required"
        )
    kind = kind.strip()

    table = datasource.get("table") or ""
    custom_sql = datasource.get("custom_sql") or ""
    if not isinstance(table, str) or not isinstance(custom_sql, str):
        raise HTTPException(
            status_code=400, detail="table and custom_sql must be strings"
        )
    if bool(table.strip()) == bool(custom_sql.strip()):
        raise HTTPException(
            status_code=400,
            detail="exactly one of table or custom_sql is required",
        )

    try:
        connection = _connection_from_datasource(datasource, kind)
        parameters = _parameters_from_datasource(datasource)
        spec = spec_from(connection, secret_ref=connection.secretRef)
    except Exception as error:
        raise HTTPException(
            status_code=400, detail=_clean_error(error)
        ) from error

    passwords = _password_values(connection)
    store = _extract_store(passwords)
    connector = None
    try:
        try:
            connector = connector_for(connection, caller.viewer)
            dialect = getattr(connector, "dialect", None) or spec.kind
            relation = relation_for(dialect, table, custom_sql, parameters)
            schema = connector.execute(
                "SELECT * FROM " + relation + " WHERE 1=0"
            )
            columns = list(zip(schema.columns, schema.types))
            sql = extract_sql(relation, columns, request.options, dialect)
        except Exception as error:
            raise HTTPException(
                status_code=400,
                detail=_clean_error(error, passwords),
            ) from error

        record = refresh_extract(
            store, ds_id, connector, sql, mode=mode, key=key
        )
    finally:
        _close_connector(connector)

    # A failed RunRecord is a completed refresh attempt, not an HTTP error.
    return {"run": _run_out(record, passwords)}


@router.post("/extract/file")
async def run_extract_file(
    datasource_id: str = Form(...),
    action: str = Form(...),
    file: UploadFile = File(...),
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")

    ds_id = datasource_id.strip()
    if not ds_id:
        raise HTTPException(status_code=400, detail="datasource id is required")
    action = action.strip()
    if action not in ("refresh", "append"):
        raise HTTPException(
            status_code=400, detail="action must be refresh or append"
        )

    filename = file.filename or ""
    try:
        data = await file.read(_MAX_FILE_BYTES + 1)
    finally:
        await file.close()
    if len(data) > _MAX_FILE_BYTES:
        raise HTTPException(
            status_code=413, detail="file exceeds the 200 MB limit"
        )

    store = _extract_store()
    try:
        if action == "refresh":
            record = refresh_from_file(store, ds_id, data, filename)
        else:
            record = append_from_file(store, ds_id, data, filename)
    except ValueError as error:
        raise HTTPException(
            status_code=400, detail=_clean_error(error)
        ) from error

    return {"run": _run_out(record)}


@router.get("/extract/{datasource_id}")
def extract_status(
    datasource_id: str,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    store = _extract_store()
    return {
        "exists": store.exists(datasource_id),
        "runs": [_run_out(record) for record in store.runs(datasource_id)],
    }
