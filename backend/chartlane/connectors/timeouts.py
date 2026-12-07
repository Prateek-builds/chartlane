# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Cooperative query timeout support for DB-API connectors."""

import threading
from typing import Any, Optional


class Watchdog:
    """Cancel a connector when a context runs longer than ``seconds``.

    The watchdog marks :attr:`fired` before calling ``connector.cancel()`` so
    the connector can distinguish a timeout from an explicit cancellation.
    A ``None`` duration disables the timer.
    """

    def __init__(self, connector: Any, seconds: Optional[float]) -> None:
        self.connector = connector
        self.seconds = seconds
        self.fired = False
        self._timer: Optional[threading.Timer] = None
        self._lock = threading.Lock()
        self._active = False

    def __enter__(self) -> "Watchdog":
        if self.seconds is None:
            return self

        delay = max(0.0, float(self.seconds))
        self._active = True
        if delay == 0.0:
            self._fire()
            return self

        timer = threading.Timer(delay, self._fire)
        timer.daemon = True
        self._timer = timer
        timer.start()
        return self

    def _fire(self) -> None:
        with self._lock:
            if not self._active:
                return
            self.fired = True
            self._active = False

        try:
            self.connector.cancel()
        except Exception:
            # The running execute() still observes ``fired``. Cancellation is
            # best-effort because driver-specific cancel methods may fail after
            # the server has already finished or discarded the query.
            pass

    def __exit__(self, exc_type: Any, exc_value: Any, traceback: Any) -> None:
        with self._lock:
            self._active = False
        if self._timer is not None:
            self._timer.cancel()


__all__ = ["Watchdog"]
