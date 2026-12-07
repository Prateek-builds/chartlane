# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""In-memory connector used by tests and local simulations."""

import threading
import time
from typing import Dict, List, Mapping, Optional, Tuple

from chartlane.connectors.base import (
    Connector,
    QueryCancelled,
    QueryResult,
    QueryTimeout,
    TableInfo,
)
from chartlane.identity import ViewerContext


class FakeConnector(Connector):
    """A connector that records SQL and returns configured results."""

    dialect = "duckdb"

    def __init__(
        self,
        results: Optional[Mapping[str, QueryResult]] = None,
        viewer: Optional[ViewerContext] = None,
        delay: float = 0.0,
        fail_with: Optional[Exception] = None,
        table_infos: Optional[List[TableInfo]] = None,
    ) -> None:
        self.results: Dict[str, QueryResult] = (
            dict(results) if results is not None else {}
        )
        self.viewer = viewer
        self.delay = float(delay)
        self.fail_with = fail_with
        self.table_infos = list(table_infos) if table_infos is not None else []
        self.statements: List[Tuple[str, Optional[str]]] = []
        self._closed = True
        self._cancel_event = threading.Event()

    @property
    def closed(self) -> bool:
        return self._closed

    def connect(self) -> None:
        self._cancel_event.clear()
        self._closed = False

    def execute(self, sql: str, timeout: Optional[float] = None) -> QueryResult:
        self._cancel_event.clear()
        username = self.viewer.username if self.viewer is not None else None
        self.statements.append((sql, username))

        if self.fail_with is not None:
            raise self.fail_with

        self._wait_for_delay(timeout)
        if self._cancel_event.is_set():
            raise QueryCancelled("Query was cancelled")

        result = self.results.get(sql)
        if result is None:
            return QueryResult(columns=[], types=[], rows=[])
        return result

    def _wait_for_delay(self, timeout: Optional[float]) -> None:
        started = time.monotonic()
        delay_deadline = started + max(0.0, self.delay)
        timeout_deadline = None
        if timeout is not None:
            timeout_deadline = started + max(0.0, float(timeout))

        while True:
            if self._cancel_event.is_set():
                raise QueryCancelled("Query was cancelled")

            now = time.monotonic()
            if timeout_deadline is not None and now >= timeout_deadline:
                raise QueryTimeout("Query timed out")
            if now >= delay_deadline:
                return

            wait_for = delay_deadline - now
            if timeout_deadline is not None:
                wait_for = min(wait_for, max(0.0, timeout_deadline - now))

            if self._cancel_event.wait(wait_for):
                raise QueryCancelled("Query was cancelled")

    def tables(self, schema: Optional[str] = None) -> List[TableInfo]:
        if schema is None:
            return list(self.table_infos)
        return [info for info in self.table_infos if info.schema == schema]

    def cancel(self) -> None:
        self._cancel_event.set()

    def close(self) -> None:
        self._closed = True
        self._cancel_event.set()
