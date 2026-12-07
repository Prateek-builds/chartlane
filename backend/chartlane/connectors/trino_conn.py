# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Trino connector with service authentication and viewer impersonation."""

import threading
from typing import Any, Dict, List, Mapping, Optional, Tuple

from trino import dbapi
from trino.auth import BasicAuthentication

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

    # Pooling is delivered separately from the connector implementation. Keep
    # the public identity exception available in connector-only installations;
    # when the real pools module exists, it is always imported normally above.
    import sys
    import types as module_types

    class IdentityRequired(ConnectorError):
        """Raised when a connection requires a viewer identity."""

    IdentityRequired.__module__ = "chartlane.connectors.pools"
    _pools_module = module_types.ModuleType("chartlane.connectors.pools")
    _pools_module.__doc__ = (
        "Connector-only fallback exposing the viewer identity exception."
    )
    _pools_module.__package__ = "chartlane.connectors"
    _pools_module.IdentityRequired = IdentityRequired
    _pools_module.__all__ = ["IdentityRequired"]
    sys.modules["chartlane.connectors.pools"] = _pools_module
    _connectors_package = sys.modules.get("chartlane.connectors")
    if _connectors_package is not None:
        setattr(_connectors_package, "pools", _pools_module)

from chartlane.connectors.registry import register
from chartlane.connectors.timeouts import Watchdog
from chartlane.connectors.types import map_type
from chartlane.identity import ViewerContext


class _RunningQuery:
    """Cancellation state for one cursor execution."""

    def __init__(self, cursor: Any) -> None:
        self.cursor = cursor
        self.cancel_requested = threading.Event()


class TrinoConnector(Connector):
    """A lazy Trino DB-API connection.

    With ``identity="impersonate"``, the DB-API ``user`` is the viewer while
    authentication still uses the service account. This lets Trino and its
    authorization plugins evaluate the viewer's identity rather than the
    service account's identity.
    """

    dialect = "trino"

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
        service_user = self._credentials.get("user", "")
        service_password = self._credentials.get("password", "")
        identity = (self.spec.identity or "none").strip().lower()

        if identity == "impersonate":
            username = (
                getattr(self.viewer, "username", "")
                if self.viewer is not None
                else ""
            )
            if not isinstance(username, str) or not username.strip():
                raise IdentityRequired(
                    "Trino impersonation requires a viewer with a username"
                )
            user = username
        elif identity == "none":
            user = service_user
        else:
            raise ConnectorError("Unsupported Trino identity mode: %s" % identity)

        kwargs: Dict[str, Any] = dict(self.spec.options or {})
        kwargs.update(
            {
                "host": self.spec.host,
                "port": self.spec.port or 8080,
                "catalog": self.spec.database,
                "schema": self.spec.schema,
                "user": user,
            }
        )

        # Explicit credentials always define the service authentication. An
        # auth object supplied through options remains available for anonymous
        # or externally authenticated configurations without a secret.
        if self._credentials and service_password:
            auth = BasicAuthentication(service_user, service_password)
        else:
            auth = kwargs.get("auth")
        kwargs["auth"] = auth

        if auth is not None and not kwargs.get("http_scheme"):
            kwargs["http_scheme"] = "https"
        return kwargs

    def connect(self) -> None:
        with self._lock:
            if self._conn is not None and not self._closed:
                return

            # Build and validate identity before calling the driver. In
            # particular, missing impersonation identity must never open a
            # connection under the service account.
            kwargs = self._connection_kwargs()
            connection = dbapi.connect(**kwargs)
            self._conn = connection
            self._closed = False

    @staticmethod
    def _raise_for_cancellation(
        watchdog: Watchdog, state: _RunningQuery
    ) -> None:
        # Timeout takes precedence if an explicit cancellation and the
        # watchdog happen to race with one another.
        if watchdog.fired:
            raise QueryTimeout("Trino query timed out")
        if state.cancel_requested.is_set():
            raise QueryCancelled("Trino query was cancelled")

    def execute(self, sql: str, timeout: Optional[float] = None) -> QueryResult:
        self.connect()

        with self._lock:
            connection = self._conn
            if connection is None or self._closed:
                raise ConnectorError("Trino connection is closed")
            cursor = connection.cursor()
            state = _RunningQuery(cursor)
            self._running = state

        watchdog = Watchdog(self, timeout)
        try:
            with watchdog:
                self._raise_for_cancellation(watchdog, state)
                cursor.execute(sql)
                self._raise_for_cancellation(watchdog, state)

                description = cursor.description or ()
                rows = [list(row) for row in cursor.fetchall()]
                self._raise_for_cancellation(watchdog, state)

                columns: List[str] = []
                types: List[str] = []
                for item in description:
                    columns.append(str(item[0]))
                    type_code = item[1] if len(item) > 1 else None
                    types.append(map_type(type_code))

                return QueryResult(columns=columns, types=types, rows=rows)
        except (QueryTimeout, QueryCancelled):
            raise
        except Exception as exc:
            if watchdog.fired:
                raise QueryTimeout("Trino query timed out") from exc
            if state.cancel_requested.is_set():
                raise QueryCancelled("Trino query was cancelled") from exc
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
            cursor = state.cursor

        try:
            cursor.cancel()
        except Exception:
            # The cancellation flag still makes the running execute() report
            # QueryCancelled if the driver returns or raises later.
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
                "SELECT table_name, column_name, data_type "
                "FROM information_schema.columns "
                "WHERE table_schema = '%s' "
                "ORDER BY table_name, ordinal_position" % schema_literal
            )
            includes_schema = False
        else:
            statement = (
                "SELECT table_schema, table_name, column_name, data_type "
                "FROM information_schema.columns "
                "ORDER BY table_schema, table_name, ordinal_position"
            )
            includes_schema = True

        result = self.execute(statement)
        grouped: Dict[Tuple[str, str], TableInfo] = {}

        for row in result.rows:
            if includes_schema and len(row) >= 4:
                table_schema = str(row[0])
                table_name = str(row[1])
                column_name = str(row[2])
                driver_type = row[3]
            elif len(row) >= 3:
                table_schema = str(selected_schema or "")
                table_name = str(row[0])
                column_name = str(row[1])
                driver_type = row[2]
            else:
                raise ConnectorError(
                    "Unexpected information_schema.columns result row"
                )

            key = (table_schema, table_name)
            info = grouped.get(key)
            if info is None:
                info = TableInfo(
                    name=table_name,
                    schema=table_schema,
                    columns=[],
                )
                grouped[key] = info
            info.columns.append((column_name, map_type(driver_type)))

        return list(grouped.values())


def factory(
    spec: ConnectionSpec,
    credentials: Dict[str, str],
    viewer: Optional[ViewerContext],
) -> TrinoConnector:
    return TrinoConnector(spec, credentials, viewer)


register("trino", factory)


__all__ = ["TrinoConnector", "factory"]
