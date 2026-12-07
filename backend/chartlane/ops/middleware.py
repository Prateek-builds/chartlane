# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure ASGI request identification, metrics, and access logging."""
import logging
import time
import uuid
from typing import Any, Awaitable, Callable, Dict, MutableMapping, Optional

from starlette.routing import Match

from chartlane.ops import metrics
from chartlane.ops.logging import request_id_var

Scope = MutableMapping[str, Any]
Message = Dict[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]

_access_logger = logging.getLogger("chartlane.access")
_unlogged_paths = frozenset({"/healthz", "/readyz", "/metrics"})


def _route_template(route: Any) -> Optional[str]:
    if route is None:
        return None
    template = getattr(route, "path_format", None) or getattr(route, "path", None)
    if isinstance(template, str) and template:
        return template
    return None


def _route_label(scope: Scope) -> str:
    """Use the matched route template, avoiding raw paths for unmatched URLs."""
    template = _route_template(scope.get("route"))
    if template is not None:
        return template

    # Starlette versions that do not add ``route`` to the scope can still be
    # matched against the application's routes after the router has run.
    app = scope.get("app")
    routes = getattr(app, "routes", ()) or ()
    partial_template = None
    for candidate in routes:
        matches = getattr(candidate, "matches", None)
        if matches is None:
            continue
        try:
            match, _ = matches(scope)
        except Exception:
            continue
        candidate_template = _route_template(candidate)
        if match == Match.FULL and candidate_template is not None:
            return candidate_template
        if match == Match.PARTIAL and partial_template is None:
            partial_template = candidate_template

    return partial_template or "unmatched"


class RequestMetricsMiddleware:
    """Collect request metrics and emit JSON-compatible access log records."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        request_id = None
        for name, value in scope.get("headers", []):
            if name.lower() == b"x-request-id":
                request_id = value.decode("latin-1")
                break
        if not request_id:
            request_id = uuid.uuid4().hex
        request_id_bytes = request_id.encode("latin-1")

        method = scope.get("method", "")
        path = scope.get("path", "")
        status_code = 500
        started = time.perf_counter()
        token = request_id_var.set(request_id)

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = int(message["status"])
                headers = [
                    (name, value)
                    for name, value in message.get("headers", [])
                    if name.lower() != b"x-request-id"
                ]
                headers.append((b"x-request-id", request_id_bytes))
                outgoing = dict(message)
                outgoing["headers"] = headers
                await send(outgoing)
                return
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            elapsed = time.perf_counter() - started
            try:
                metrics.observe_request(
                    method,
                    _route_label(scope),
                    status_code,
                    elapsed,
                )
                if path not in _unlogged_paths:
                    _access_logger.info(
                        "request",
                        extra={
                            "method": method,
                            "path": path,
                            "status": status_code,
                            "ms": round(elapsed * 1000.0, 3),
                            "request_id": request_id,
                        },
                    )
            finally:
                request_id_var.reset(token)
