# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""MySQL connector with viewer-checked initial SQL and server-side cancellation."""

import threading
from typing import Any, Dict, List, Mapping, Optional, Tuple

import pymysql

from chartlane.connectors.base import (
    ConnectionSpec, Connector, ConnectorError, QueryCancelled, QueryResult,
    QueryTimeout, TableInfo,
)
try:
    from chartlane.connectors.pools import IdentityRequired
except ModuleNotFoundError as exc:
    if exc.name != "chartlane.connectors.pools":
        raise

    class IdentityRequired(ConnectorError):
        """Raised when a viewer identity is required."""

from chartlane.connectors.registry import register
from chartlane.connectors.timeouts import Watchdog
from chartlane.connectors.types import map_type
from chartlane.identity import ViewerContext


class _RunningQuery:
    def __init__(self, cursor: Any) -> None:
        self.cursor = cursor
        self.cancel_requested = threading.Event()


_MYSQL_TYPES = {
    0: "real", 1: "integer", 2: "integer", 3: "integer", 4: "real",
    5: "real", 7: "datetime", 8: "integer", 9: "integer", 10: "date",
    12: "datetime", 13: "integer", 14: "date", 16: "boolean",
    17: "datetime", 18: "datetime", 246: "real",
}


def _result_type(type_code: Any) -> str:
    if isinstance(type_code, int):
        return _MYSQL_TYPES.get(type_code, "string")
    return map_type(type_code)


class MySQLConnector(Connector):
    """Lazy MySQL DB-API connection; initial SQL is managed by ViewerPools."""

    dialect = "mysql"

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
        identity = (self.spec.identity or "none").strip().lower()
        if identity == "initial_sql":
            username = getattr(self.viewer, "username", "") if self.viewer else ""
            if not isinstance(username, str) or not username.strip():
                raise IdentityRequired(
                    "MySQL initial SQL identity requires a viewer with a username"
                )
        elif identity != "none":
            raise ConnectorError("Unsupported MySQL identity mode: %s" % identity)

        kwargs: Dict[str, Any] = dict(self.spec.options or {})
        kwargs.update(
            host=self.spec.host,
            port=self.spec.port or 3306,
            user=self._credentials.get("user", ""),
            password=self._credentials.get("password", ""),
            database=self.spec.database,
        )
        return kwargs

    def connect(self) -> None:
        with self._lock:
            if self._conn is not None and not self._closed:
                return
            # Validate identity before opening a service-account connection.
            connection = pymysql.connect(**self._connection_kwargs())
            self._conn = connection
            self._closed = False

    @staticmethod
    def _check_cancelled(watchdog: Watchdog, state: _RunningQuery) -> None:
        if watchdog.fired:
            raise QueryTimeout("MySQL query timed out")
        if state.cancel_requested.is_set():
            raise QueryCancelled("MySQL query was cancelled")

    def execute(self, sql: str, timeout: Optional[float] = None) -> QueryResult:
        self.connect()
        with self._lock:
            connection = self._conn
            if connection is None or self._closed:
                raise ConnectorError("MySQL connection is closed")
            cursor = connection.cursor()
            state = _RunningQuery(cursor)
            self._running = state

        watchdog = Watchdog(self, timeout)
        try:
            with watchdog:
                self._check_cancelled(watchdog, state)
                cursor.execute(sql)
                self._check_cancelled(watchdog, state)
                description = cursor.description or ()
                rows = [list(row) for row in cursor.fetchall()]
                self._check_cancelled(watchdog, state)
                columns = [str(item[0]) for item in description]
                types = [
                    _result_type(item[1] if len(item) > 1 else None)
                    for item in description
                ]
                return QueryResult(columns=columns, types=types, rows=rows)
        except (QueryTimeout, QueryCancelled):
            raise
        except Exception as exc:
            if watchdog.fired:
                raise QueryTimeout("MySQL query timed out") from exc
            if state.cancel_requested.is_set():
                raise QueryCancelled("MySQL query was cancelled") from exc
            raise
        finally:
            with self._lock:
                if self._running is state:
                    self._running = None
            try:
                cursor.close()
            except Exception:
                pass

    def cancel(self) -> None:
        with self._lock:
            state = self._running
            if state is None:
                return
            state.cancel_requested.set()
            connection = self._conn
        if connection is None:
            return

        # Some wrappers provide a local supplement; pymysql itself uses KILL.
        local_kill = getattr(connection, "kill_query", None)
        if callable(local_kill):
            try:
                local_kill()
            except Exception:
                pass
        try:
            thread_id = getattr(connection, "thread_id", None)
            connection_id = thread_id() if callable(thread_id) else thread_id
            if connection_id is None:
                connection_id = getattr(connection, "_thread_id", None)
            connection_id = int(connection_id)
        except Exception:
            return

        killer = None
        try:
            killer = pymysql.connect(**self._connection_kwargs())
            kill_cursor = killer.cursor()
            kill_cursor.execute("KILL QUERY %d" % connection_id)
        except Exception:
            pass
        finally:
            if killer is not None:
                try:
                    killer.close()
                except Exception:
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
        selected = schema if schema is not None else (
            self.spec.schema or self.spec.database
        )
        if selected:
            literal = str(selected).replace("'", "''")
            statement = (
                "SELECT table_name, column_name, data_type "
                "FROM information_schema.columns WHERE table_schema = '%s' "
                "ORDER BY table_name, ordinal_position" % literal
            )
        else:
            statement = (
                "SELECT table_schema, table_name, column_name, data_type "
                "FROM information_schema.columns "
                "ORDER BY table_schema, table_name, ordinal_position"
            )
        result = self.execute(statement)
        grouped: Dict[Tuple[str, str], TableInfo] = {}
        for row in result.rows:
            if not selected and len(row) >= 4:
                table_schema = str(row[0])
                table_name, column_name, driver_type = row[1:4]
            elif len(row) >= 3:
                table_schema = str(selected or "")
                table_name, column_name, driver_type = row[:3]
            else:
                raise ConnectorError("Unexpected information_schema.columns row")
            table_name = str(table_name)
            key = (table_schema, table_name)
            info = grouped.get(key)
            if info is None:
                info = TableInfo(name=table_name, schema=table_schema, columns=[])
                grouped[key] = info
            info.columns.append((str(column_name), map_type(driver_type)))
        return list(grouped.values())


def factory(
    spec: ConnectionSpec,
    credentials: Dict[str, str],
    viewer: Optional[ViewerContext],
) -> MySQLConnector:
    return MySQLConnector(spec, credentials, viewer)


register("mysql", factory)

__all__ = ["MySQLConnector", "factory"]
