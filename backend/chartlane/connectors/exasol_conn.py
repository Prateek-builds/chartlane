# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Exasol connector using service credentials and pool-managed viewer identity."""

import threading
from typing import Any, Dict, List, Mapping, Optional, Tuple

import pyexasol

from chartlane.connectors.base import (
    ConnectionSpec,
    Connector,
    ConnectorError,
    QueryCancelled,
    QueryResult,
    QueryTimeout,
    TableInfo,
)

try:
    from chartlane.connectors.pools import IdentityRequired
except ModuleNotFoundError as exc:
    if exc.name != "chartlane.connectors.pools":
        raise
    import sys
    import types as module_types

    class IdentityRequired(ConnectorError):
        """Raised when a connection requires a viewer identity."""

    IdentityRequired.__module__ = "chartlane.connectors.pools"
    _pools_module = module_types.ModuleType("chartlane.connectors.pools")
    _pools_module.__package__ = "chartlane.connectors"
    _pools_module.IdentityRequired = IdentityRequired
    sys.modules["chartlane.connectors.pools"] = _pools_module

from chartlane.connectors.registry import register
from chartlane.connectors.timeouts import Watchdog
from chartlane.connectors.types import map_type
from chartlane.identity import ViewerContext


class _RunningQuery:
    """Cancellation state for one Exasol statement."""

    def __init__(self, connection: Any) -> None:
        self.connection = connection
        self.cancel_requested = threading.Event()


def _map_exasol_type(type_name: Any, scale: Any = None) -> str:
    """Map an Exasol type, including scale-aware DECIMAL handling."""

    text = "" if type_name is None else str(type_name).strip()
    base = text.split("(", 1)[0].strip().upper()
    if base not in {"DECIMAL", "DEC", "NUMERIC", "NUMBER"}:
        return map_type(type_name)

    if scale is None and "(" in text:
        parameters = text.split("(", 1)[1].rstrip(")").split(",")
        if len(parameters) > 1:
            scale = parameters[1].strip()

    if scale is not None:
        try:
            if int(scale) == 0:
                return "integer"
        except (TypeError, ValueError):
            pass
    return "real"


class ExasolConnector(Connector):
    """A lazy Exasol connection.

    ViewerPools runs the configured initial SQL after opening a connection.
    This connector only retains its viewer and never runs initial SQL itself.
    """

    dialect = "exasol"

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
        kwargs.update(
            {
                "dsn": "%s:%s" % (self.spec.host, self.spec.port or 8563),
                "user": self._credentials.get("user", ""),
                "password": self._credentials.get("password", ""),
                "schema": self.spec.schema,
            }
        )
        return kwargs

    def connect(self) -> None:
        with self._lock:
            if self._conn is not None and not self._closed:
                return
            connection = pyexasol.connect(**self._connection_kwargs())
            self._conn = connection
            self._closed = False

    def _check_identity(self) -> None:
        identity = (self.spec.identity or "none").strip().lower()
        if identity not in {"none", "initial_sql"}:
            raise ConnectorError("Unsupported Exasol identity mode: %s" % identity)
        if identity == "initial_sql" and self.viewer is None:
            raise IdentityRequired("Exasol initial SQL identity requires a viewer")

    @staticmethod
    def _raise_for_cancellation(
        watchdog: Watchdog, state: _RunningQuery
    ) -> None:
        if watchdog.fired:
            raise QueryTimeout("Exasol query timed out")
        if state.cancel_requested.is_set():
            raise QueryCancelled("Exasol query was cancelled")

    def execute(self, sql: str, timeout: Optional[float] = None) -> QueryResult:
        self._check_identity()
        self.connect()

        with self._lock:
            connection = self._conn
            if connection is None or self._closed:
                raise ConnectorError("Exasol connection is closed")
            state = _RunningQuery(connection)
            self._running = state

        watchdog = Watchdog(self, timeout)
        try:
            with watchdog:
                self._raise_for_cancellation(watchdog, state)
                statement = connection.execute(sql)
                self._raise_for_cancellation(watchdog, state)

                description = statement.columns() or {}
                rows = [list(row) for row in statement.fetchall()]
                self._raise_for_cancellation(watchdog, state)

                columns: List[str] = []
                types: List[str] = []
                for name, details in description.items():
                    columns.append(str(name))
                    if isinstance(details, Mapping):
                        driver_type = details.get("type")
                        scale = details.get("scale")
                    else:
                        driver_type = details
                        scale = None
                    types.append(_map_exasol_type(driver_type, scale))

                return QueryResult(columns=columns, types=types, rows=rows)
        except (QueryTimeout, QueryCancelled):
            raise
        except Exception as exc:
            if watchdog.fired:
                raise QueryTimeout("Exasol query timed out") from exc
            if state.cancel_requested.is_set():
                raise QueryCancelled("Exasol query was cancelled") from exc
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
            connection.abort_query()
        except Exception:
            # The cancellation flag still reports cancellation if the driver
            # has already finished or discarded the statement.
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
        if selected_schema:
            schema_literal = str(selected_schema).replace("'", "''")
            statement = (
                "SELECT column_table, column_name, column_type "
                "FROM SYS.EXA_ALL_COLUMNS "
                "WHERE column_schema = '%s' "
                "ORDER BY column_table, column_name" % schema_literal
            )
        else:
            statement = (
                "SELECT column_schema, column_table, column_name, column_type "
                "FROM SYS.EXA_ALL_COLUMNS "
                "ORDER BY column_schema, column_table, column_name"
            )

        result = self.execute(statement)
        grouped: Dict[Tuple[str, str], TableInfo] = {}
        for row in result.rows:
            if selected_schema:
                if len(row) < 3:
                    raise ConnectorError("Unexpected EXA_ALL_COLUMNS result row")
                table_schema = str(selected_schema)
                table_name, column_name, driver_type = row[0], row[1], row[2]
            else:
                if len(row) < 4:
                    raise ConnectorError("Unexpected EXA_ALL_COLUMNS result row")
                table_schema, table_name, column_name, driver_type = row[:4]
                table_schema = str(table_schema)

            key = (table_schema, str(table_name))
            info = grouped.get(key)
            if info is None:
                info = TableInfo(name=key[1], schema=key[0], columns=[])
                grouped[key] = info
            info.columns.append(
                (str(column_name), _map_exasol_type(driver_type))
            )

        return list(grouped.values())


def factory(
    spec: ConnectionSpec,
    credentials: Dict[str, str],
    viewer: Optional[ViewerContext],
) -> ExasolConnector:
    return ExasolConnector(spec, credentials, viewer)


register("exasol", factory)


__all__ = ["ExasolConnector", "factory"]
