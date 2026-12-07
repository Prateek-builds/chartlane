# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Liveness, readiness, and Prometheus metrics endpoints."""
import threading
from typing import Any, Dict

from fastapi import APIRouter
from fastapi.responses import JSONResponse, Response
from sqlalchemy import text

from chartlane.ops import metrics, state
from chartlane.server.config import get_settings
from chartlane.server.db import make_engine

router = APIRouter()

_engines: Dict[str, Any] = {}
_engines_lock = threading.Lock()


def _engine_for_url(url: str) -> Any:
    """Return the shared readiness engine for a database URL."""
    with _engines_lock:
        engine = _engines.get(url)
        if engine is None:
            engine = make_engine(url)
            _engines[url] = engine
        return engine


@router.get("/healthz")
def healthz() -> Dict[str, str]:
    """Report process liveness without performing any I/O."""
    return {"status": "ok"}


def _details() -> dict:
    """Non-failing facts for operators: is Hyper extract conversion available (False on linux/arm64)?"""
    try:
        from chartlane.importer import hyper

        return {"hyper": bool(hyper.available())}
    except Exception:
        return {"hyper": False}


@router.get("/readyz")
def readyz() -> JSONResponse:
    """Check database connectivity unless the process is draining."""
    if state.draining:
        return JSONResponse(
            status_code=503,
            content={
                "status": "not ready",
                "checks": {"database": "draining"},
            },
        )

    try:
        engine = _engine_for_url(get_settings().db_url)
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        # Database exceptions can contain the full URL, including credentials.
        # Expose only the exception class name in the readiness response.
        return JSONResponse(
            status_code=503,
            content={
                "status": "not ready",
                "checks": {"database": type(exc).__name__},
            },
        )

    return JSONResponse(
        status_code=200,
        content={"status": "ready", "checks": {"database": "ok"}, "details": _details()},
    )


@router.get("/metrics")
def metrics_endpoint() -> Response:
    """Expose the current metrics registry in Prometheus text format."""
    return Response(
        content=metrics.render(),
        media_type="text/plain; version=0.0.4",
    )
