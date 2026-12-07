# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Combined API router for the ChartLane Desktop sidecar."""

from fastapi import APIRouter

from .api_local import router as local_router
from .api_server import router as server_router
from .api_pack import router as pack_router
from .api_extract import router as extract_router
from .api_prefs import router as prefs_router
from .state import DesktopState, get_state, set_state


router = APIRouter(prefix="/api/desktop")
router.include_router(local_router)
router.include_router(server_router)
router.include_router(pack_router)
router.include_router(extract_router)
router.include_router(prefs_router)


__all__ = ["DesktopState", "get_state", "router", "set_state"]
