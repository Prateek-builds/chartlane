# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Health and datasource HTTP endpoints for ChartLane."""
from typing import Any, Dict, List, Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
)
from pydantic import BaseModel
from sqlalchemy.orm import Session

from chartlane.api.server_deps import get_db
from chartlane.api.server_guard import (
    CREATOR_ROLES,
    Caller,
    get_caller as _guard_get_caller,
    require_role,
)
from chartlane.data import store
from chartlane.identity import ANONYMOUS
from chartlane.server import security
from chartlane.server.config import get_settings
from chartlane.server.models import User


router = APIRouter()


def get_caller(
    request: Request, db: Session = Depends(get_db)
) -> Caller:
    """Resolve a caller while retaining standalone legacy/demo behaviour.

    A completely unprovisioned standalone instance has no server accounts to
    authenticate against. Keep its pre-server anonymous behaviour; as soon as
    an account exists, the server guard decides every anonymous or signed-in
    call, including non-development 401 responses and CSRF enforcement.
    """
    has_credentials = bool(
        request.cookies.get(security.COOKIE_NAME)
        or request.headers.get("Authorization")
    )
    if (
        not get_settings().dev
        and not has_credentials
        and db.query(User.id).first() is None
    ):
        return Caller(cur=None, viewer=ANONYMOUS, db=db)
    return _guard_get_caller(request, db)


class ConnectionRequest(BaseModel):
    """JSON payload used to register a database connection."""

    kind: str
    url: str
    table: Optional[str] = None
    sql: Optional[str] = None
    mode: str = "live"
    name: Optional[str] = None


def _not_found(datasource_id: str) -> HTTPException:
    return HTTPException(
        status_code=404,
        detail="Datasource not found: %s" % datasource_id,
    )


def _bad_request(error: Exception) -> HTTPException:
    message = str(error) or error.__class__.__name__
    return HTTPException(status_code=400, detail=message)


@router.get("/api/health")
def health() -> Dict[str, bool]:
    return {"ok": True}


@router.get("/api/datasources")
def list_datasources(
    caller: Caller = Depends(get_caller),
) -> List[Dict[str, Any]]:
    return store.list_datasources()


@router.post("/api/datasources/upload")
def upload_datasource(
    file: UploadFile = File(...),
    name: Optional[str] = Form(None),
    interpreter: bool = Form(False),
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    try:
        contents = file.file.read()
        return store.add_upload(
            file.filename or "",
            contents,
            name=name,
            interpreter=interpreter,
        )
    except Exception as error:
        raise _bad_request(error) from error


@router.post("/api/datasources/connect")
def connect_datasource(
    request: ConnectionRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    try:
        return store.add_connection(
            kind=request.kind,
            url=request.url,
            table=request.table,
            sql=request.sql,
            mode=request.mode,
            name=request.name,
        )
    except Exception as error:
        raise _bad_request(error) from error


class DerivedRequest(BaseModel):
    """A query over a stored data source: previewed, or saved as a new data source (Custom SQL, Pivot)."""

    sql: str
    name: Optional[str] = None
    limit: int = 100


@router.get("/api/datasources/{datasource_id}/relation")
def datasource_relation(
    datasource_id: str,
    caller: Caller = Depends(get_caller),
) -> Dict[str, str]:
    require_role(caller, CREATOR_ROLES, "write custom SQL")
    try:
        return {"relation": store.relation_of(datasource_id)}
    except KeyError as error:
        raise _not_found(datasource_id) from error
    except Exception as error:
        raise _bad_request(error) from error


@router.post("/api/datasources/{datasource_id}/query/preview")
def preview_datasource_query(
    datasource_id: str,
    request: DerivedRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "write custom SQL")
    try:
        return store.preview_query(
            datasource_id, request.sql, max(1, min(int(request.limit), 1000))
        )
    except KeyError as error:
        raise _not_found(datasource_id) from error
    except Exception as error:
        raise _bad_request(error) from error


@router.post("/api/datasources/{datasource_id}/query")
def create_datasource_from_query(
    datasource_id: str,
    request: DerivedRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    try:
        return store.add_derived(datasource_id, request.sql, request.name or "")
    except KeyError as error:
        raise _not_found(datasource_id) from error
    except Exception as error:
        raise _bad_request(error) from error


@router.post("/api/datasources/{datasource_id}/refresh")
def refresh_datasource(
    datasource_id: str,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    try:
        return store.refresh(datasource_id)
    except KeyError as error:
        raise _not_found(datasource_id) from error
    except Exception as error:
        raise _bad_request(error) from error


@router.get("/api/datasources/{datasource_id}/fields")
def datasource_fields(
    datasource_id: str,
    caller: Caller = Depends(get_caller),
) -> List[Dict[str, Any]]:
    try:
        # Validate the registry entry before opening its engine. Besides
        # producing the appropriate 404, this also initializes demo data in
        # the same way as the other datasource lookup operations.
        store.get_datasource(datasource_id)
        engine = store.get_engine(datasource_id)
    except KeyError as error:
        raise _not_found(datasource_id) from error

    # Engine.fields() already returns inferred, API-ready field metadata.
    return engine.fields()


@router.get("/api/datasources/{datasource_id}/preview")
def datasource_preview(
    datasource_id: str,
    limit: int = 100,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    """First rows of a registered data source (the data source page of the CURRENT connection shows them)."""
    from chartlane.connectors.connect_common import json_safe

    limit = max(1, min(int(limit), 1000))
    try:
        store.get_datasource(datasource_id)
        engine = store.get_engine(datasource_id)
    except KeyError as error:
        raise _not_found(datasource_id) from error
    columns, rows = engine.execute("SELECT * FROM %s LIMIT %d" % (engine.relation, limit + 1))
    types = dict(engine.columns())
    return {
        "columns": [{"name": c, "type": str(types.get(c, ""))} for c in columns],
        "rows": [[json_safe(v) for v in row] for row in rows[:limit]],
        "truncated": len(rows) > limit,
    }


@router.delete("/api/datasources/{datasource_id}")
def delete_datasource(
    datasource_id: str,
    caller: Caller = Depends(get_caller),
) -> Dict[str, bool]:
    require_role(caller, CREATOR_ROLES, "create or change data sources")
    try:
        store.delete_datasource(datasource_id)
    except KeyError as error:
        raise _not_found(datasource_id) from error
    return {"ok": True}
