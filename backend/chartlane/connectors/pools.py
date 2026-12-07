# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Thread-safe, viewer-aware connector pools.

Connections are never shared between viewer identities. Depending on the data
source's identity mode, a pool either contains one shared connection group or
one group per viewer username.
"""

import threading
import time
from contextlib import contextmanager
from typing import Callable, Dict, Iterator, List, Optional, Tuple

from chartlane.connectors import running
from chartlane.connectors.base import (
    ConnectionSpec,
    Connector,
    ConnectorError,
    QueryResult,
)
from chartlane.connectors.customsql import fill_initial_sql, split_statements
from chartlane.identity import ViewerContext


__all__ = ["IdentityRequired", "ViewerPools"]


class IdentityRequired(ConnectorError):
    """Raised when a data source requires a signed-in viewer identity."""


ConnectorFactory = Callable[[ConnectionSpec, Optional[ViewerContext]], Connector]


class _ViewerEntry:
    """Pool state for one username (or the single shared identity)."""

    def __init__(self, viewer: Optional[ViewerContext]) -> None:
        # The first context establishes the identity for this username. Using
        # it for subsequent opens also keeps full-name substitution consistent.
        self.viewer = viewer
        self.idle: List[Connector] = []
        self.checked_out: Dict[int, Connector] = {}
        self.opening = 0
        self.last_used = 0

    @property
    def open_count(self) -> int:
        return len(self.idle) + len(self.checked_out)

    @property
    def reserved_count(self) -> int:
        """Connections that exist or are currently being created."""
        return self.open_count + self.opening


class ViewerPools:
    """Maintain bounded connector pools keyed by viewer username.

    ``connector_factory`` is called as ``connector_factory(spec, viewer)``.
    For ``identity="none"``, viewer is always ``None`` and all callers share a
    single pool. For the other identity modes, a non-empty viewer username is
    mandatory.
    """

    def __init__(
        self,
        spec: ConnectionSpec,
        connector_factory: ConnectorFactory,
        max_per_viewer: int = 2,
        max_viewers: int = 50,
        acquire_timeout: float = 30,
    ) -> None:
        if spec.identity not in ("none", "impersonate", "initial_sql"):
            raise ConnectorError("Unknown connector identity mode: %s" % spec.identity)
        if max_per_viewer < 1:
            raise ValueError("max_per_viewer must be at least 1")
        if max_viewers < 1:
            raise ValueError("max_viewers must be at least 1")
        if acquire_timeout < 0:
            raise ValueError("acquire_timeout must not be negative")

        self.spec = spec
        self.connector_factory = connector_factory
        self.max_per_viewer = int(max_per_viewer)
        self.max_viewers = int(max_viewers)
        self.acquire_timeout = float(acquire_timeout)

        self._condition = threading.Condition(threading.Lock())
        self._pools: Dict[str, _ViewerEntry] = {}
        self._closed = False
        self._clock = 0

    def _identity_key(
        self, viewer: Optional[ViewerContext]
    ) -> Tuple[str, Optional[ViewerContext]]:
        if self.spec.identity == "none":
            # Empty username is the shared key; the supplied viewer is ignored.
            return "", None

        username = getattr(viewer, "username", "") if viewer is not None else ""
        if not isinstance(username, str) or not username:
            raise IdentityRequired(
                "This data source requires a viewer with a non-empty username"
            )
        return username, viewer

    def _touch(self, entry: _ViewerEntry) -> None:
        """Update LRU state; the condition lock must be held by the caller."""
        self._clock += 1
        entry.last_used = self._clock

    def _eviction_candidate(self) -> Optional[str]:
        """Find the least recently used fully idle viewer, if any."""
        candidate_key: Optional[str] = None
        candidate_used = 0

        for key, entry in self._pools.items():
            # An opening connection is also excluded: evicting its entry while
            # construction is in progress would orphan the reservation.
            if entry.checked_out or entry.opening:
                continue
            if candidate_key is None or entry.last_used < candidate_used:
                candidate_key = key
                candidate_used = entry.last_used

        return candidate_key

    @staticmethod
    def _close_quietly(connector: Connector) -> None:
        try:
            connector.close()
        except Exception:
            # Closing discarded connections must not mask the query or
            # initialization error that caused them to be discarded.
            pass

    def _open_connection(self, viewer: Optional[ViewerContext]) -> Connector:
        # Keep this check immediately before factory invocation as well as in
        # _identity_key, so no factory can ever run without required identity.
        if self.spec.identity in ("impersonate", "initial_sql"):
            username = getattr(viewer, "username", "") if viewer is not None else ""
            if not isinstance(username, str) or not username:
                raise IdentityRequired(
                    "This data source requires a viewer with a non-empty username"
                )

        connector: Optional[Connector] = None
        try:
            connector = self.connector_factory(self.spec, viewer)
            connector.connect()

            if self.spec.identity == "initial_sql" and self.spec.initial_sql:
                dialect = getattr(connector, "dialect", self.spec.kind)
                initial_sql = fill_initial_sql(
                    self.spec.initial_sql, viewer, dialect=dialect
                )
                for statement in split_statements(initial_sql):
                    connector.execute(statement)

            return connector
        except BaseException:
            if connector is not None:
                self._close_quietly(connector)
            raise

    def _acquire(
        self, viewer: Optional[ViewerContext]
    ) -> Tuple[str, Connector]:
        key, requested_viewer = self._identity_key(viewer)
        deadline = time.monotonic() + self.acquire_timeout
        evicted: List[Connector] = []

        with self._condition:
            while True:
                if self._closed:
                    raise ConnectorError("ViewerPools is closed")

                entry = self._pools.get(key)

                if entry is not None:
                    while entry.idle:
                        candidate = entry.idle.pop()
                        if candidate.closed:
                            continue
                        entry.checked_out[id(candidate)] = candidate
                        self._touch(entry)
                        return key, candidate

                if entry is None:
                    if len(self._pools) >= self.max_viewers:
                        victim_key = self._eviction_candidate()
                        if victim_key is not None:
                            victim = self._pools.pop(victim_key)
                            evicted = list(victim.idle)
                            victim.idle[:] = []
                            entry = _ViewerEntry(requested_viewer)
                            self._pools[key] = entry
                            self._touch(entry)
                    else:
                        entry = _ViewerEntry(requested_viewer)
                        self._pools[key] = entry
                        self._touch(entry)

                if (
                    entry is not None
                    and entry.reserved_count < self.max_per_viewer
                ):
                    # Reserve capacity before releasing the lock. This prevents
                    # concurrent openers from exceeding max_per_viewer.
                    entry.opening += 1
                    viewer_for_open = entry.viewer
                    break

                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ConnectorError("Timed out acquiring a pooled connection")
                self._condition.wait(remaining)

        # Driver close/connect calls happen outside the condition lock so a slow
        # driver does not block unrelated viewers.
        for old_connector in evicted:
            self._close_quietly(old_connector)

        try:
            connector = self._open_connection(viewer_for_open)
        except BaseException:
            with self._condition:
                entry = self._pools.get(key)
                if entry is not None:
                    entry.opening -= 1
                    if entry.reserved_count == 0:
                        # A connection that never opened need not retain a
                        # viewer slot. Waiting threads are notified below.
                        del self._pools[key]
                self._condition.notify_all()
            raise

        rejected = False
        with self._condition:
            entry = self._pools.get(key)
            if self._closed or entry is None:
                rejected = True
                if entry is not None:
                    entry.opening -= 1
            else:
                entry.opening -= 1
                entry.checked_out[id(connector)] = connector
                self._touch(entry)
            self._condition.notify_all()

        if rejected:
            self._close_quietly(connector)
            raise ConnectorError("ViewerPools was closed while opening a connection")

        return key, connector

    def _release(self, key: str, connector: Connector) -> None:
        should_close = False

        with self._condition:
            entry = self._pools.get(key)
            token = id(connector)
            if entry is None or entry.checked_out.get(token) is not connector:
                should_close = True
            else:
                del entry.checked_out[token]
                self._touch(entry)
                if self._closed or connector.closed:
                    should_close = True
                else:
                    entry.idle.append(connector)
            self._condition.notify_all()

        if should_close:
            self._close_quietly(connector)

    def _discard(self, key: str, connector: Connector) -> None:
        with self._condition:
            entry = self._pools.get(key)
            token = id(connector)
            if entry is not None and entry.checked_out.get(token) is connector:
                del entry.checked_out[token]
                # Retain the empty viewer entry so stats reports open=0 and so
                # its identity remains available for a subsequent connection.
                self._touch(entry)
            self._condition.notify_all()

        self._close_quietly(connector)

    @contextmanager
    def connection(self, viewer: Optional[ViewerContext]) -> Iterator[Connector]:
        """Acquire a connection and return it to the pool on normal exit.

        If the wrapped body raises, the connection is closed and permanently
        removed rather than being returned for reuse.
        """
        key, connector = self._acquire(viewer)
        try:
            yield connector
        except BaseException:
            self._discard(key, connector)
            raise
        else:
            self._release(key, connector)

    def run(
        self,
        viewer: Optional[ViewerContext],
        sql: str,
        timeout: Optional[float] = None,
    ) -> QueryResult:
        """Execute one statement on a connection belonging to ``viewer``."""
        query_id = running.current_query_id.get()
        with self.connection(viewer) as connector:
            if query_id is None:
                return connector.execute(sql, timeout=timeout)

            owner = getattr(viewer, "username", "") if viewer is not None else ""
            running.register(query_id, owner or "", connector)
            try:
                return connector.execute(sql, timeout=timeout)
            finally:
                running.unregister(query_id)

    def stats(self) -> Dict[str, Dict[str, int]]:
        """Return open and idle connection counts for every retained viewer."""
        with self._condition:
            return {
                username: {
                    "open": entry.open_count,
                    "idle": len(entry.idle),
                }
                for username, entry in self._pools.items()
            }

    def close(self) -> None:
        """Close every pooled connection and reject all subsequent acquires."""
        connections: List[Connector] = []

        with self._condition:
            if self._closed:
                return
            self._closed = True

            for entry in self._pools.values():
                connections.extend(entry.idle)
                connections.extend(entry.checked_out.values())
            self._pools.clear()
            self._condition.notify_all()

        for connector in connections:
            self._close_quietly(connector)
