# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""DuckDB connector with interruption-based cancellation and timeouts."""

import os
import threading
import time
from typing import Any, Callable, Dict, List, Mapping, Optional, Tuple

import duckdb

from chartlane.connectors.base import (
    ConnectionSpec,
    Connector,
    ConnectorError,
    QueryCancelled,
    QueryResult,
    QueryTimeout,
    TableInfo,
)
from chartlane.connectors.registry import register
from chartlane.connectors.timeouts import Watchdog
from chartlane.connectors.types import map_type
from chartlane.identity import ViewerContext

try:
    from chartlane.data.filelock import retry_on_conflict
except ImportError:

    def retry_on_conflict(operation: Callable[[], Any]) -> Any:
        """Retry DuckDB file-lock conflicts for approximately 20 seconds."""
        deadline = time.monotonic() + 20.0
        while True:
            try:
                return operation()
            except Exception as exc:
                message = str(exc).lower()
                is_conflict = (
                    "could not set lock" in message
                    or "conflicting lock" in message
                )
                remaining = deadline - time.monotonic()
                if not is_conflict or remaining <= 0:
                    raise
                time.sleep(min(0.1, remaining))


class _RunningQuery:
    """Cancellation state for one DuckDB execution."""

    def __init__(self, connection: Any) -> None:
        self.connection = connection
        self.cancel_requested = threading.Event()


class DuckDBConnector(Connector):
    """A lazy DuckDB connection backed by a file or in-memory database."""

    dialect = "duckdb"

    def __init__(
        self,
        spec: ConnectionSpec,
        credentials: Optional[Mapping[str, str]] = None,
        viewer: Optional[ViewerContext] = None,
    ) -> None:
        self.spec = spec
        self.viewer = viewer
        self._credentials = dict(credentials or {})
        self._conn: Any = None
        self._closed = True
        self._running: Optional[_RunningQuery] = None
        self._lock = threading.RLock()

    @property
    def closed(self) -> bool:
        with self._lock:
            return self._closed or self._conn is None

    def _connection_kwargs(self) -> Dict[str, Any]:
        kwargs: Dict[str, Any] = dict(self.spec.options or {})
        database = self.spec.database
        if (
            database
            and database != ":memory:"
            and not database.startswith(":")
            and os.path.exists(database)
            and "read_only" not in kwargs
        ):
            kwargs["read_only"] = True
        kwargs["database"] = database or ":memory:"
        return kwargs

    def connect(self) -> None:
        with self._lock:
            if self._conn is not None and not self._closed:
                return
            kwargs = self._connection_kwargs()
            self._conn = retry_on_conflict(lambda: duckdb.connect(**kwargs))
            self._closed = False

    @staticmethod
    def _raise_for_cancellation(
        watchdog: Watchdog, state: _RunningQuery
    ) -> None:
        # Timeout takes precedence if explicit cancellation races with it.
        if watchdog.fired:
            raise QueryTimeout("DuckDB query timed out")
        if state.cancel_requested.is_set():
            raise QueryCancelled("DuckDB query was cancelled")

    def execute(self, sql: str, timeout: Optional[float] = None) -> QueryResult:
        self.connect()
        with self._lock:
            connection = self._conn
            if connection is None or self._closed:
                raise ConnectorError("DuckDB connection is closed")
            state = _RunningQuery(connection)
            self._running = state

        watchdog = Watchdog(self, timeout)
        try:
            with watchdog:
                self._raise_for_cancellation(watchdog, state)
                cursor = connection.execute(sql)
                if cursor is None:
                    cursor = connection
                self._raise_for_cancellation(watchdog, state)

                description = cursor.description or ()
                rows = [list(row) for row in cursor.fetchall()]
                self._raise_for_cancellation(watchdog, state)

                columns = [str(item[0]) for item in description]
                types = [
                    map_type(item[1] if len(item) > 1 else None)
                    for item in description
                ]
                return QueryResult(columns=columns, types=types, rows=rows)
        except (QueryTimeout, QueryCancelled):
            raise
        except Exception as exc:
            if watchdog.fired:
                raise QueryTimeout("DuckDB query timed out") from exc
            if state.cancel_requested.is_set():
                raise QueryCancelled("DuckDB query was cancelled") from exc
            raise
        finally:
            with self._lock:
                if self._running is state:
                    self._running = None

    def cancel(self) -> None:
        with self._lock:
            state = self._running
            if state is None:
                return
            state.cancel_requested.set()
            connection = state.connection

        try:
            connection.interrupt()
        except Exception:
            # The flag still lets execute() report cancellation if the driver
            # has already finished or cannot interrupt the current operation.
            pass

    def close(self) -> None:
        self.cancel()
        with self._lock:
            connection = self._conn
            self._conn = None
            self._closed = True
        if connection is not None:
            connection.close()

    def tables(self, schema: Optional[str] = None) -> List[TableInfo]:
        selected_schema = schema if schema is not None else self.spec.schema
        statement = (
            "SELECT table_schema, table_name, column_name, data_type "
            "FROM information_schema.columns"
        )
        if selected_schema:
            schema_literal = str(selected_schema).replace("'", "''")
            statement += " WHERE table_schema = '%s'" % schema_literal
        statement += " ORDER BY table_schema, table_name, ordinal_position"

        result = self.execute(statement)
        grouped: Dict[Tuple[str, str], TableInfo] = {}
        for row in result.rows:
            if len(row) < 4:
                raise ConnectorError(
                    "Unexpected information_schema.columns result row"
                )
            table_schema = str(row[0])
            table_name = str(row[1])
            key = (table_schema, table_name)
            info = grouped.get(key)
            if info is None:
                info = TableInfo(
                    name=table_name, schema=table_schema, columns=[]
                )
                grouped[key] = info
            info.columns.append((str(row[2]), map_type(row[3])))
        return list(grouped.values())


def factory(
    spec: ConnectionSpec,
    credentials: Dict[str, str],
    viewer: Optional[ViewerContext],
) -> DuckDBConnector:
    return DuckDBConnector(spec, credentials, viewer)


register("duckdb", factory)

__all__ = ["DuckDBConnector", "factory"]
