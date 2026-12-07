# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Versioned REST API router and model registration."""
from importlib import import_module

from .common import make_rest_router


router = make_rest_router()
_loaded_modules = {}

# Route modules are delivered independently. An unavailable optional module,
# including one whose optional dependencies are not installed yet, must not
# prevent the authentication routes and its database model from loading.
for _module_name in (
    "auth",
    "users_groups",
    "projects",
    "workbooks_views",
    "datasources",
    "permissions",
    "schedules",
    "users_groups_write",
    "projects_write",
    "content_write",
    "permissions_write",
    "publish",
    "jobs_schedules_w",
    "jobs_tasks_w",
    "jobs_subs_w",
    "uploads",
    "auth_extra",
    "users_import",
    "downloads",
    "view_export",
):
    try:
        _module = import_module(__name__ + "." + _module_name)
    except ImportError:
        continue

    _loaded_modules[_module_name] = _module

    # Export the model as soon as auth is loaded so sibling modules can safely
    # import it while this package is still being initialized.
    if _module_name == "auth":
        PersonalAccessToken = _module.PersonalAccessToken

    _module_router = getattr(_module, "router", None)
    if _module_router is not None:
        router.include_router(_module_router)

__all__ = ["router"]
if "auth" in _loaded_modules:
    __all__.append("PersonalAccessToken")
