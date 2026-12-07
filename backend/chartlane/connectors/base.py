# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared connector interfaces, configuration types, and exceptions."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, List, Mapping, Optional, Tuple


class ConnectorError(Exception):
    """Base exception for connector failures."""


class QueryTimeout(ConnectorError):
    """Raised when a query exceeds its execution timeout."""


class QueryCancelled(ConnectorError):
    """Raised when a running query is cancelled."""


class SecretError(ConnectorError):
    """Raised when connection credentials cannot be resolved safely."""


@dataclass(frozen=True)
class ConnectionSpec:
    """Connection configuration; credentials are referenced, never stored here."""

    kind: str
    host: str = ""
    port: int = 0
    database: str = ""
    schema: str = ""
    secret_ref: str = ""
    options: Mapping[str, Any] = field(default_factory=dict)
    identity: str = "none"
    initial_sql: str = ""


@dataclass
class QueryResult:
    """A materialized query result using DuckDB-style type names."""

    columns: List[str]
    types: List[str]
    rows: List[list]


@dataclass
class TableInfo:
    """Metadata for a table and its columns."""

    name: str
    schema: str
    columns: List[Tuple[str, str]]


class Connector(ABC):
    """Abstract interface implemented by every data-source connector."""

    dialect: str

    @abstractmethod
    def connect(self) -> None:
        """Open the underlying connection."""

    @abstractmethod
    def execute(self, sql: str, timeout: Optional[float] = None) -> QueryResult:
        """Execute SQL and return its materialized result."""

    @abstractmethod
    def tables(self, schema: Optional[str] = None) -> List[TableInfo]:
        """List available tables, optionally restricted to one schema."""

    @abstractmethod
    def cancel(self) -> None:
        """Request cancellation of the currently running query."""

    @abstractmethod
    def close(self) -> None:
        """Close the underlying connection."""

    @property
    @abstractmethod
    def closed(self) -> bool:
        """Whether the connector is closed."""

    def __enter__(self) -> "Connector":
        self.connect()
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self.close()
