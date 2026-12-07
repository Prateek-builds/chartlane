# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Timing instrumentation for connectors used by the data engine.

``chartlane.data.run`` imports ``create_connector`` directly, so patching only the
registry would not instrument the factory used by the engine. This module
patches that imported name while keeping the original factory as the wrapped
callable.
"""
import functools
import threading
import time
from typing import Any

from chartlane.ops import metrics


_FACTORY_MARKER = "_chartlane_ops_instrumented_factory"
_EXECUTE_MARKER = "_chartlane_ops_timed_execute"
_LOCK = threading.Lock()


def _time_connector(connector: Any, kind: str) -> Any:
    """Replace a connector's execute method with a query-timing closure."""
    with _LOCK:
        execute = connector.execute
        # A factory may return a shared connector. Do not add another timing
        # closure when that connector has already been instrumented.
        if getattr(execute, _EXECUTE_MARKER, False) is True:
            return connector

        @functools.wraps(execute)
        def timed_execute(*args: Any, **kwargs: Any) -> Any:
            started = time.perf_counter()
            ok = False
            try:
                result = execute(*args, **kwargs)
                ok = True
                return result
            finally:
                metrics.observe_query(kind, time.perf_counter() - started, ok)

        setattr(timed_execute, _EXECUTE_MARKER, True)
        setattr(connector, "execute", timed_execute)
        return connector


def instrument_connectors() -> None:
    """Instrument the connector factory referenced by ``chartlane.data.run``.

    The operation is idempotent: repeated calls leave the existing wrapper in
    place, preventing duplicate query observations. Factory arguments are
    forwarded unchanged so viewer and factory-override behaviour is preserved.
    """
    # Import lazily to avoid importing the data engine when the ops package is
    # imported for unrelated purposes.
    from chartlane.data import run as run_module

    with _LOCK:
        original = run_module.create_connector
        if getattr(original, _FACTORY_MARKER, False) is True:
            return

        @functools.wraps(original)
        def create_connector(spec: Any, *args: Any, **kwargs: Any) -> Any:
            connector = original(spec, *args, **kwargs)
            return _time_connector(connector, spec.kind)

        setattr(create_connector, _FACTORY_MARKER, True)
        run_module.create_connector = create_connector


__all__ = ["instrument_connectors"]
