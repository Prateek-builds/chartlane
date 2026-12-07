# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Operational application integration for ChartLane."""
from typing import Any


_INSTALL_FLAG = "_chartlane_ops_installed"


def install(app: Any) -> Any:
    """Install logging, request metrics, probes, and connector instrumentation.

    Installation is safe to repeat for the same application. The application
    attribute is set only after all components have been installed, so a failed
    installation can be retried without being mistaken for a successful one.
    """
    if getattr(app, _INSTALL_FLAG, False) is True:
        return app

    # Keep these imports local: importing chartlane.ops should not eagerly import
    # the database, data-engine, or ASGI middleware dependency graphs.
    from chartlane.ops.health import router as health_router
    from chartlane.ops.instrument import instrument_connectors
    from chartlane.ops.logging import configure_logging
    from chartlane.ops.middleware import RequestMetricsMiddleware

    configure_logging()
    instrument_connectors()
    app.add_middleware(RequestMetricsMiddleware)
    app.include_router(health_router)
    setattr(app, _INSTALL_FLAG, True)
    return app


__all__ = ["install"]
