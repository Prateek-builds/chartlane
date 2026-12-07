# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Endpoints used by the sheet-authoring UI."""

from typing import Any, Dict, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import chartlane.compiler.filter_values as filter_values_compiler
from chartlane.compiler.errors import FormulaError
from chartlane.compiler.measure_range import measure_range
import chartlane.jobs.stores
from chartlane.api.query import get_caller
from chartlane.api.query_runner import (
    preview_datasource,
    extract_unavailable_http,
    resolve_datasource,
)
from chartlane.api.server_guard import Caller, check_query
from chartlane.data.field_meta import fields_with_sources
from chartlane.data.run import build_engine


router = APIRouter()


class FilterValuesRequest(BaseModel):
    workbook: Dict[str, Any]
    sheet: Dict[str, Any]
    pill: Dict[str, Any]
    # Keep this as a string rather than a Literal: the compiler supplies the
    # consistent ValueError/HTTP-400 behaviour for unsupported modes.
    mode: str = "relevant"
    parameter_values: Optional[Dict[str, Any]] = Field(
        default=None, alias="parameterValues"
    )
    limit: int = 1000
    workbook_id: Optional[int] = Field(default=None, alias="workbookId")
    workbook_name: Optional[str] = Field(default=None, alias="workbookName")


class WorkbookFieldsRequest(BaseModel):
    workbook: Dict[str, Any]
    datasource: str
    workbook_id: Optional[int] = Field(default=None, alias="workbookId")
    workbook_name: Optional[str] = Field(default=None, alias="workbookName")


def _engine_with_datasource(
    caller: Caller,
    workbook: Dict[str, Any],
    datasource_id: str,
    parameter_values: Optional[Dict[str, Any]],
) -> Tuple[Any, Dict[str, Any]]:
    """Resolve once and retain the source for engine-execution error mapping."""
    sheet = {"datasource": datasource_id}
    datasource = resolve_datasource(caller, workbook, sheet)
    try:
        engine = build_engine(
            workbook,
            datasource,
            caller.viewer,
            parameter_values,
            None,
            chartlane.jobs.stores.get_extract_store(),
        )
    except Exception as error:
        extract_error = extract_unavailable_http(error, datasource)
        if extract_error is not None:
            raise extract_error from error
        raise
    return engine, datasource


def _engine(
    caller: Caller,
    workbook: Dict[str, Any],
    datasource_id: str,
    parameter_values: Optional[Dict[str, Any]],
) -> Any:
    """Build an engine for either a workbook data source or a legacy store id."""
    engine, _ = _engine_with_datasource(
        caller,
        workbook,
        datasource_id,
        parameter_values,
    )
    return engine


def _is_workbook_datasource(
    workbook: Dict[str, Any], datasource_id: str
) -> bool:
    entries = workbook.get("datasources")
    if not isinstance(entries, list):
        return False
    return any(
        isinstance(entry, dict) and entry.get("id") == datasource_id
        for entry in entries
    )


@router.post("/api/filter-values")
def filter_values_for_card(
    request: FilterValuesRequest,
    caller: Caller = Depends(get_caller),
) -> Any:
    check_query(
        caller,
        wid=request.workbook_id,
        name=request.workbook_name,
    )
    datasource: Optional[Dict[str, Any]] = None
    try:
        engine, datasource = _engine_with_datasource(
            caller,
            request.workbook,
            request.sheet["datasource"],
            request.parameter_values,
        )
        return filter_values_compiler.filter_values(
            request.workbook,
            request.sheet,
            request.pill,
            engine,
            request.mode,
            request.limit,
            request.parameter_values,
            caller.viewer,
        )
    except ValueError as error:
        if datasource is not None:
            extract_error = extract_unavailable_http(error, datasource)
            if extract_error is not None:
                raise extract_error from error
        return JSONResponse(
            status_code=400,
            content={"detail": str(error)},
        )
    except Exception as error:
        # Engine-building failures are checked in _engine_with_datasource.
        # This check covers failures while executing the filter-values query.
        if datasource is not None:
            extract_error = extract_unavailable_http(error, datasource)
            if extract_error is not None:
                raise extract_error from error
        raise


class MeasureRangeRequest(BaseModel):
    workbook: Dict[str, Any]
    sheet: Dict[str, Any]
    pill: Dict[str, Any]
    mode: str = "relevant"
    parameter_values: Optional[Dict[str, Any]] = Field(
        default=None, alias="parameterValues"
    )
    workbook_id: Optional[int] = Field(default=None, alias="workbookId")
    workbook_name: Optional[str] = Field(default=None, alias="workbookName")


@router.post("/api/measure-range")
def measure_range_for_filter(
    request: MeasureRangeRequest,
    caller: Caller = Depends(get_caller),
) -> Any:
    """Min / max of an aggregated measure at the sheet's level of detail: the range a measure filter opens on."""
    check_query(
        caller,
        wid=request.workbook_id,
        name=request.workbook_name,
    )
    datasource: Optional[Dict[str, Any]] = None
    try:
        engine, datasource = _engine_with_datasource(
            caller,
            request.workbook,
            request.sheet["datasource"],
            request.parameter_values,
        )
        return measure_range(
            request.workbook,
            request.sheet,
            request.pill,
            engine,
            request.mode,
            request.parameter_values,
            caller.viewer,
        )
    except ValueError as error:
        if datasource is not None:
            extract_error = extract_unavailable_http(error, datasource)
            if extract_error is not None:
                raise extract_error from error
        return JSONResponse(
            status_code=400,
            content={"detail": str(error)},
        )
    except FormulaError as error:
        return JSONResponse(
            status_code=400,
            content={"detail": error.message, "pos": error.pos},
        )
    except Exception as error:
        if datasource is not None:
            extract_error = extract_unavailable_http(error, datasource)
            if extract_error is not None:
                raise extract_error from error
        raise


class DatasourcePreviewRequest(BaseModel):
    workbook: Dict[str, Any]
    datasource: str
    limit: int = 100
    workbook_id: Optional[int] = Field(default=None, alias="workbookId")
    workbook_name: Optional[str] = Field(default=None, alias="workbookName")
    filters: Optional[list] = None


@router.post("/api/datasource-preview")
def datasource_preview_for_workbook(
    request: DatasourcePreviewRequest,
    caller: Caller = Depends(get_caller),
) -> Any:
    """Preview grid of the current connection on the Data Source tab: published, connector, extract and registered sources."""
    check_query(caller, wid=request.workbook_id, name=request.workbook_name)
    return preview_datasource(caller, request.workbook, request.datasource, request.limit, request.filters)


@router.post("/api/workbook-fields")
def fields_for_workbook(
    request: WorkbookFieldsRequest,
    caller: Caller = Depends(get_caller),
) -> Any:
    check_query(
        caller,
        wid=request.workbook_id,
        name=request.workbook_name,
    )
    try:
        engine, datasource = _engine_with_datasource(
            caller,
            request.workbook,
            request.datasource,
            None,
        )
    except HTTPException:
        # Resolution reports authentication, permission, and published-source
        # errors using their original status and detail.
        raise
    except KeyError as error:
        # The id resolved to the legacy store, which does not know it (for
        # example an imported source without a published link).
        raise HTTPException(
            status_code=404,
            detail="Data source not found: {}".format(request.datasource),
        ) from error
    except Exception as error:
        # An id declared by the workbook may represent an extract or published
        # connection. Do not disguise failures building those engines as an
        # unknown legacy store id.
        if _is_workbook_datasource(request.workbook, request.datasource):
            raise
        raise HTTPException(
            status_code=404,
            detail="Data source not found: {}".format(request.datasource),
        ) from error

    try:
        return fields_with_sources(engine, datasource)
    except Exception as error:
        # Keep the existing HTTPException, ValueError, and KeyError behaviour
        # for all other execution failures.
        extract_error = extract_unavailable_http(error, datasource)
        if extract_error is not None:
            raise extract_error from error
        raise
