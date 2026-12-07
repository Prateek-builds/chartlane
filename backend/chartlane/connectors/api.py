# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Database connection, preview, and datasource registration endpoints."""

import re
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from chartlane.api.data import get_caller
from chartlane.api.server_deps import get_db
from chartlane.api.server_guard import CREATOR_ROLES, Caller, require_role
from chartlane.connectors.connect_common import (
    ConnectionIn, connector_for, json_safe, kinds_payload, relation_for,
    spec_from,
)
from chartlane.connectors.messages import friendly_error
from chartlane.connectors import definitions as _definitions  # noqa: F401  (registers the connect_definitions table)
from chartlane.connectors import pool_versions as _pool_versions  # noqa: F401  (registers datasource_versions)

router = APIRouter(prefix="/api/connect")


class ConnectionRequest(BaseModel):
    connection: ConnectionIn


class PreviewRequest(ConnectionRequest):
    table: str = ""
    customSql: str = ""
    parameters: Dict[str, Any] = Field(default_factory=dict)
    limit: int = 100


class ExtractOptions(BaseModel):
    mode: str = "full"
    key: str = ""


class DatasourceRequest(BaseModel):
    name: str
    connection: ConnectionIn
    table: str = ""
    customSql: str = ""
    parameters: List[Dict[str, Any]] = Field(default_factory=list)
    mode: str = "live"
    extract: ExtractOptions = Field(default_factory=ExtractOptions)
    filters: List[Dict[str, Any]] = Field(default_factory=list)
    model: Optional[Dict[str, Any]] = None                       # v0.4: joins, unions, relationships (contracts/sheet-spec.md)
    connections: Optional[Dict[str, Dict[str, Any]]] = None      # model tables' connections by key (c1, c2 ...)


def _validate_kind(conn: ConnectionIn) -> None:
    known = {item["kind"] for item in kinds_payload()}
    # The fake connector supports embedded deployments and tests, but is not
    # advertised as a user-facing database kind.
    known.add("fake")
    if conn.kind not in known:
        raise HTTPException(
            status_code=400, detail="Unknown connector kind: %s" % conn.kind
        )


def _pool_for(conn: ConnectionIn) -> Any:
    """Create a short-lived viewer-aware pool for one API operation."""
    from chartlane.connectors.pools import ViewerPools

    spec = spec_from(conn)

    def factory(_spec: Any, viewer: Any) -> Any:
        # Transient credentials remain outside ConnectionSpec and are never
        # used as pool keys or included in a datasource response.
        return connector_for(conn, viewer)

    return ViewerPools(spec, factory, max_per_viewer=1, max_viewers=1)


def _close_pool(pool: Optional[Any]) -> None:
    if pool is None:
        return
    try:
        pool.close()
    except Exception:
        # Closing must not hide the useful connection or query error.
        pass


def _rollback_quietly(db: Session) -> None:
    try:
        db.rollback()
    except Exception:
        pass


def _detail(error: Exception, conn: ConnectionIn) -> str:
    try:
        return friendly_error(
            error,
            conn.kind,
            conn.host,
            conn.database,
            secrets=(conn.password, conn.user),
        )
    except Exception:
        # Do not fall back to an unredacted driver message.
        return error.__class__.__name__


def _connector_bad_request(
    error: Exception, conn: ConnectionIn
) -> HTTPException:
    return HTTPException(status_code=400, detail=_detail(error, conn))


def _owner_and_site(caller: Caller) -> Tuple[int, int]:
    if caller.cur is None:
        return 0, 0
    return caller.cur.site.id, caller.cur.user.id


def _validate_relation(table: str, custom_sql: str) -> None:
    if bool(table) == bool(custom_sql):
        raise HTTPException(
            status_code=400,
            detail="Provide exactly one of table or customSql",
        )


@router.get("/kinds")
def get_kinds(
    caller: Caller = Depends(get_caller),
) -> List[Dict[str, Any]]:
    require_role(caller, CREATOR_ROLES, "connect to data")
    return kinds_payload()


@router.post("/test")
def test_connection(
    request: ConnectionRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "connect to data")
    conn = request.connection
    _validate_kind(conn)
    pool: Optional[Any] = None
    try:
        pool = _pool_for(conn)
        with pool.connection(caller.viewer) as connector:
            connector.execute("SELECT 1")
        return {"ok": True, "serverInfo": ""}
    except Exception as error:
        # Connection failures are expected user input problems, not HTTP 500s.
        return {"ok": False, "error": _detail(error, conn)}
    finally:
        _close_pool(pool)


@router.post("/tables")
def list_tables(
    request: ConnectionRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "connect to data")
    conn = request.connection
    _validate_kind(conn)
    pool: Optional[Any] = None
    try:
        pool = _pool_for(conn)
        with pool.connection(caller.viewer) as connector:
            tables = connector.tables(conn.schema or None)[:2000]
        return {
            "tables": [
                {
                    "schema": table.schema or "",
                    "name": table.name,
                    "columns": [
                        {"name": name, "type": type_name}
                        for name, type_name in table.columns
                    ],
                }
                for table in tables
            ]
        }
    except Exception as error:
        raise _connector_bad_request(error, conn) from error
    finally:
        _close_pool(pool)


@router.post("/preview")
def preview_connection(
    request: PreviewRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "connect to data")
    conn = request.connection
    _validate_kind(conn)
    table = request.table.strip()
    custom_sql = request.customSql.strip()
    _validate_relation(table, custom_sql)
    if request.limit < 1 or request.limit > 1000:
        raise HTTPException(
            status_code=400, detail="limit must be between 1 and 1000"
        )

    started = time.monotonic()
    pool: Optional[Any] = None
    try:
        from chartlane.compiler.dialects import render

        pool = _pool_for(conn)
        with pool.connection(caller.viewer) as connector:
            dialect = getattr(connector, "dialect", conn.kind)
            from chartlane.connectors.connect_common import preview_sql

            sql = preview_sql(
                dialect, table, custom_sql, request.parameters, request.limit + 1
            )
            result = connector.execute(sql)

        truncated = len(result.rows) > request.limit
        columns = []
        for index, name in enumerate(result.columns):
            type_name = (
                result.types[index] if index < len(result.types) else ""
            )
            columns.append({"name": name, "type": type_name})
        rows = [
            [json_safe(value) for value in row]
            for row in result.rows[: request.limit]
        ]
        return {
            "columns": columns,
            "rows": rows,
            "truncated": truncated,
            "ms": int((time.monotonic() - started) * 1000),
        }
    except Exception as error:
        raise _connector_bad_request(error, conn) from error
    finally:
        _close_pool(pool)


@router.post("/datasources", status_code=201)
def create_datasource(
    request: DatasourceRequest,
    caller: Caller = Depends(get_caller),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "connect to data")
    name = request.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name must not be empty")
    table = request.table.strip()
    custom_sql = request.customSql.strip()
    if request.model is None:
        _validate_relation(table, custom_sql)
    else:
        try:
            from chartlane.connectors.model_sql import validate_model_sql

            validate_model_sql(request.model)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
    if request.mode not in ("live", "extract"):
        raise HTTPException(
            status_code=400, detail="mode must be live or extract"
        )
    if request.extract.mode not in ("full", "incremental"):
        raise HTTPException(
            status_code=400, detail="extract mode must be full or incremental"
        )

    conn = request.connection
    try:
        # Identity is validated/defaulted before anything is stored (shared rule: connectors/identity_default.py).
        from chartlane.connectors.identity_default import normalise_datasource_content
        from chartlane.server.errors import BadInput

        normalised = normalise_datasource_content(
            {"kind": conn.kind, "connection": {"identity": conn.identity, "initial_sql": conn.initialSql}}
        )
        conn.identity = normalised["connection"]["identity"]
    except BadInput as error:
        raise HTTPException(status_code=422, detail=error.detail) from error
    secret_ref = conn.secretRef
    try:
        # Validate the kind before storing anything, so invalid requests do
        # not leave orphaned encrypted credentials behind.
        spec_from(conn)
        if conn.user or conn.password:
            from chartlane.connectors.secretstore import put_secret

            site_id, owner_id = _owner_and_site(caller)
            secret_ref = put_secret(
                db, site_id, owner_id, conn.user, conn.password
            )
            spec = spec_from(conn, secret_ref=secret_ref)
            # resolve_secret may use another session, so make the row durable
            # before returning the datasource to the caller.
            db.commit()
        else:
            spec = spec_from(conn, secret_ref=secret_ref)
    except Exception as error:
        _rollback_quietly(db)
        raise _connector_bad_request(error, conn) from error

    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    slug = slug or "datasource"
    datasource: Dict[str, Any] = {
        "id": "ds_%s_%s" % (slug, uuid.uuid4().hex[:4]),
        "name": name,
        "kind": spec.kind,
        "connection": {
            "host": spec.host,
            "port": spec.port,
            "database": spec.database,
            "schema": spec.schema,
            "secret_ref": spec.secret_ref,
            "identity": spec.identity,
            "initial_sql": spec.initial_sql,
            "options": dict(spec.options or {}),
        },
        "mode": request.mode,
        "extract": {"mode": request.extract.mode, "key": request.extract.key},
        "filters": request.filters,
        "parameters": request.parameters,
    }
    if table:
        datasource["table"] = table
    elif custom_sql:
        datasource["custom_sql"] = custom_sql
    if request.model is not None:
        datasource["model"] = request.model
        datasource["connections"] = _model_connections(request.connections or {}, caller, db)
    try:
        from chartlane.connectors import definitions

        site_id, owner_id = _owner_and_site(caller)
        definitions.save_definition(db, site_id, owner_id, datasource)
        db.commit()
    except Exception as error:
        _rollback_quietly(db)
        raise _connector_bad_request(error, conn) from error
    return {"datasource": datasource}


def _model_connections(connections: Dict[str, Dict[str, Any]], caller: Any, db: Session) -> Dict[str, Any]:
    """Each connection of a model gets its own stored secret; the data source keeps only secret references."""
    out: Dict[str, Any] = {}
    for key, raw in connections.items():
        try:
            conn = ConnectionIn(**raw)
            _validate_kind(conn)
            spec = spec_from(conn, secret_ref=conn.secretRef)
            secret_ref = conn.secretRef
            if conn.user or conn.password:
                from chartlane.connectors.secretstore import put_secret

                site_id, owner_id = _owner_and_site(caller)
                secret_ref = put_secret(db, site_id, owner_id, conn.user, conn.password)
                db.commit()
        except Exception as error:
            raise _connector_bad_request(error, ConnectionIn(kind=str(raw.get("kind", "")))) from error
        out[str(key)] = {
            "kind": spec.kind, "host": spec.host, "port": spec.port, "database": spec.database, "schema": spec.schema,
            "secret_ref": secret_ref, "identity": spec.identity, "initial_sql": spec.initial_sql, "options": dict(spec.options or {}),
        }
    return out


@router.delete("/secrets/{secret_id}")
def remove_secret(
    secret_id: str,
    caller: Caller = Depends(get_caller),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    require_role(caller, CREATOR_ROLES, "connect to data")
    from chartlane.connectors.secretstore import delete_secret

    _site_id, owner_id = _owner_and_site(caller)
    ref = secret_id if secret_id.startswith("store:") else "store:%s" % secret_id
    try:
        removed = delete_secret(db, ref, owner_id=owner_id)
        if removed:
            db.commit()
    except Exception as error:
        _rollback_quietly(db)
        raise HTTPException(
            status_code=400, detail="Could not delete the stored secret"
        ) from error
    if not removed:
        # Ownership mismatches are indistinguishable from missing secrets.
        raise HTTPException(status_code=404, detail="Secret not found")
    return {"ok": True}


for _extra in ("credentials_api", "published_edit", "model_api"):
    try:
        _mod = __import__("chartlane.connectors." + _extra, fromlist=["router"])
        router.include_router(_mod.router)
    except Exception:
        # Optional extensions, including extensions built for another Pydantic
        # major version, must not disable the core connection endpoints.
        pass

try:
    from chartlane.connectors import connect_extract
except ImportError:
    pass
except Exception:
    # Optional extract support must not prevent core route registration.
    pass
else:
    try:
        router.include_router(connect_extract.router)
    except Exception:
        # A partial optional integration cannot turn core endpoints into 404s.
        pass
