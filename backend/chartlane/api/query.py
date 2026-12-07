# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Sheet query, calculation validation, and function catalog endpoints."""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from chartlane.api.query_runner import (
    is_unreachable_value_error,
    resolve_blend_datasources,
    resolve_datasource,
    run_query,
    unreachable_http_error,
)
from chartlane.api.server_deps import get_db
from chartlane.api.server_guard import (
    AUTHOR_ROLES,
    Caller,
    check_query,
    get_caller as _guard_get_caller,
    require_role,
)
from chartlane.compiler import registry, translate
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.funcdef import Ctx
from chartlane.connectors import running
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


class CalcInput(BaseModel):
    name: str
    formula: str


class ParameterInput(BaseModel):
    name: str
    type: str
    value: Any = None


class QueryRequest(BaseModel):
    workbook: Dict[str, Any]
    sheet: Dict[str, Any]
    parameter_values: Optional[Dict[str, Any]] = Field(
        default=None, alias="parameterValues"
    )
    selection: Optional[Dict[str, Any]] = None
    workbook_id: Optional[int] = Field(default=None, alias="workbookId")
    workbook_name: Optional[str] = Field(default=None, alias="workbookName")
    query_id: Optional[str] = Field(
        default=None,
        alias="queryId",
        pattern=r"^[A-Za-z0-9_-]{1,64}$",
    )


class ValidateRequest(BaseModel):
    datasource: str
    formula: str
    name: Optional[str] = None
    calcs: List[CalcInput] = Field(default_factory=list)
    parameters: List[ParameterInput] = Field(default_factory=list)


def _bad_request(message: str, pos: Optional[int] = None) -> JSONResponse:
    content: Dict[str, Any] = {"detail": message}
    if pos is not None:
        content["pos"] = pos
    return JSONResponse(status_code=400, content=content)


def _invalid_sheet(error: Exception) -> JSONResponse:
    """Return a concise client error for an invalid workbook or sheet shape."""
    message = str(error).strip() or error.__class__.__name__
    if len(message) > 200:
        message = message[:197] + "..."
    return _bad_request("Invalid sheet specification: " + message)


def _legacy_datasource_is_missing(
    datasource: Optional[Dict[str, Any]]
) -> bool:
    """Distinguish a missing legacy store entry from a malformed sheet KeyError."""
    if not isinstance(datasource, dict) or datasource.get("kind") != "store":
        return False
    ds_id = datasource.get("id")
    if not isinstance(ds_id, str) or not ds_id:
        return False
    try:
        store.get_engine(ds_id)
    except KeyError:
        return True
    except Exception:
        # Preserve the original exception's invalid-sheet response if looking
        # up the store again fails for a different reason.
        return False
    return False


@router.post("/api/query")
def query_sheet(
    request: QueryRequest,
    caller: Caller = Depends(get_caller),
):
    query_id_token = running.current_query_id.set(request.query_id)
    datasource: Optional[Dict[str, Any]] = None
    try:
        check_query(
            caller,
            wid=request.workbook_id,
            name=request.workbook_name,
        )
        datasource = resolve_datasource(
            caller, request.workbook, request.sheet
        )
        datasources = resolve_blend_datasources(
            caller, request.workbook, request.sheet
        )
        return run_query(
            caller,
            request.workbook,
            request.sheet,
            request.parameter_values,
            request.selection,
            datasource,
            datasources=datasources,
        )
    except FormulaError as error:
        return _bad_request(error.message, error.pos)
    except ValueError as error:
        if is_unreachable_value_error(error):
            if datasource is None:
                ds_id = request.sheet.get("datasource", "")
                datasource = {
                    "id": ds_id,
                    "kind": "store",
                    "name": ds_id,
                }
            raise unreachable_http_error(
                caller, error, datasource
            ) from error
        return _bad_request(str(error))
    except KeyError as error:
        if _legacy_datasource_is_missing(datasource):
            raise HTTPException(404, "Data source not found") from error
        return _invalid_sheet(error)
    except (TypeError, AttributeError, IndexError) as error:
        return _invalid_sheet(error)
    finally:
        running.current_query_id.reset(query_id_token)


@router.post("/api/calc/validate")
def validate_calculation(
    request: ValidateRequest,
    caller: Caller = Depends(get_caller),
) -> Dict[str, Any]:
    require_role(caller, AUTHOR_ROLES, "validate calculations")
    engine = store.get_engine(request.datasource)
    fields = {
        field["name"]: field["type"]
        for field in engine.fields()
    }

    calcs: Dict[str, str] = {}
    for calc in request.calcs:
        if (
            request.name is not None
            and calc.name.casefold() == request.name.casefold()
        ):
            continue
        calcs[calc.name] = calc.formula

    params = {
        parameter.name: (parameter.type, parameter.value)
        for parameter in request.parameters
    }
    ctx = Ctx(
        fields=fields,
        calcs=calcs,
        params=params,
        dialect=engine.dialect,
    )
    return translate.validate(request.formula, ctx)


@router.get("/api/functions")
def list_functions(
    caller: Caller = Depends(get_caller),
) -> List[Dict[str, str]]:
    definitions = sorted(
        registry.FUNCTIONS.values(),
        key=lambda definition: (definition.category, definition.name),
    )
    return [
        {
            "name": definition.name,
            "category": definition.category,
            "syntax": definition.syntax,
            "description": definition.description,
        }
        for definition in definitions
    ]
