# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ChartLane backend entry point. Each feature area adds its own router module."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="ChartLane")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:8750"], allow_methods=["*"], allow_headers=["*"])

def _include(module: str):
    """Mount a module's router. A missing module is logged loudly; with CHARTLANE_STRICT_ROUTES=1 (set in the
    Helm chart) start-up fails instead, so a broken image never looks Ready."""
    try:
        mod = __import__(module, fromlist=["router"])
        app.include_router(mod.router)
    except ImportError as exc:
        import logging, os
        logging.getLogger("chartlane.app").error("router %s not mounted: %s", module, exc)
        if os.environ.get("CHARTLANE_STRICT_ROUTES") == "1":
            raise

_include("chartlane.connectors.cancel_api")  # M6d query cancel
_include("chartlane.connectors.api")  # M6b connect dialogs
_include("chartlane.api.data")      # M2
_include("chartlane.api.query")     # M1
_include("chartlane.api.workbooks") # M2
_include("chartlane.api.server")    # M7
_include("chartlane.importer.api") # M13
_include("chartlane.api.authoring") # M11 (filter values)
_include("chartlane.rest")          # M10 REST API
_include("chartlane.metadata.api")  # M10 catalogue
_include("chartlane.metadata.graphql_api")  # M10 GraphQL
_include("chartlane.migrate.api")      # M14
_include("chartlane.desktop.api")      # M15 (ChartLane Desktop sidecar)

try:  # M9: health, metrics, JSON logs
    from chartlane.ops import install as _install_ops
    _install_ops(app)
except ImportError:
    pass
_include("chartlane.importer.save_api") # M13/M14c
_include("chartlane.migrate.old_link") # M14 old links
