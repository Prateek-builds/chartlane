# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Aggregate router for all ChartLane Server API modules."""
import importlib

from fastapi import APIRouter

router = APIRouter()

_MODULES = (
    "chartlane.api.server_auth",
    "chartlane.api.server_sso",
    "chartlane.api.server_profile",
    "chartlane.api.server_sso_admin",
    "chartlane.api.server_embed",
    "chartlane.api.server_admin",
    "chartlane.api.server_projects",
    "chartlane.api.server_grants",
    "chartlane.api.server_sites",
    "chartlane.api.server_content",
    "chartlane.api.server_copy",
    "chartlane.api.server_items",
    "chartlane.api.server_social",
    "chartlane.api.server_share",
    "chartlane.api.server_collections",
    "chartlane.api.server_status",
    "chartlane.api.server_search",
    "chartlane.api.server_tags",
    "chartlane.api.server_views",
    "chartlane.api.server_viewfilters",
    "chartlane.api.server_exports",
    "chartlane.api.server_export_jobs",
    "chartlane.api.server_jobs",
)

for _module_name in _MODULES:
    try:
        _module = importlib.import_module(_module_name)
    except ModuleNotFoundError as exc:
        if exc.name == _module_name:
            continue
        raise
    router.include_router(_module.router)
