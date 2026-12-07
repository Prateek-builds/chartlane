# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Job handler registry and optional handler module loading."""

import importlib
from typing import Callable, Dict


class PermanentFailure(Exception):
    """A job failure that must not be retried."""


HANDLERS: Dict[str, Callable] = {}

_OPTIONAL_MODULES = (
    "chartlane.jobs.h_extract",
    "chartlane.jobs.h_subscription",
    "chartlane.jobs.h_export",
    "chartlane.jobs.h_alert",
    "chartlane.jobs.h_mail",
    "chartlane.jobs.h_purge",
    "chartlane.jobs.h_thumbnail",
    "chartlane.jobs.h_ldap_sync",
)


def register(kind: str) -> Callable[[Callable], Callable]:
    """Register a handler for a job kind."""

    def decorator(func: Callable) -> Callable:
        HANDLERS[kind] = func
        return func

    return decorator


def get_handlers() -> dict:
    """Load available handler modules and return the handler registry."""
    for module_name in _OPTIONAL_MODULES:
        try:
            importlib.import_module(module_name)
        except ModuleNotFoundError as exc:
            if exc.name != module_name:
                raise
    return HANDLERS
