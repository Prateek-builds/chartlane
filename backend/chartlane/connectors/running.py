# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Registry of currently executing queries that support cancellation."""

from __future__ import annotations

import threading
from contextvars import ContextVar
from typing import Any, Dict, Optional, Tuple


current_query_id: ContextVar[Optional[str]] = ContextVar(
    "current_query_id", default=None
)

_RUNNING: Dict[str, Tuple[str, Any]] = {}
_LOCK = threading.Lock()


def register(query_id: str, owner: str, connector: Any) -> None:
    """Associate a running query with its owner and cancellable connector."""
    with _LOCK:
        _RUNNING[query_id] = (owner or "", connector)


def unregister(query_id: str) -> None:
    """Remove a query registration, tolerating repeated or unknown removals."""
    try:
        with _LOCK:
            _RUNNING.pop(query_id, None)
    except Exception:
        # Unregistration is cleanup and must not mask a query's result or error.
        pass


def cancel(query_id: str, requester: str, is_admin: bool = False) -> bool:
    """Best-effort cancellation of an owned query; never propagate driver errors."""
    try:
        with _LOCK:
            entry = _RUNNING.get(query_id)
            if entry is None:
                return False
            owner, connector = entry
            if not is_admin and owner != requester:
                return False
    except Exception:
        # Malformed registry input or an unexpected registry error must not
        # turn the cancellation endpoint into a server error.
        return False

    # Do not hold the registry lock while calling into a database driver.
    try:
        connector.cancel()
    except Exception:
        # The cancellation method was invoked, even if the driver failed to
        # honour it. The executing query remains responsible for cleanup.
        pass
    return True


__all__ = ["cancel", "current_query_id", "register", "unregister"]
