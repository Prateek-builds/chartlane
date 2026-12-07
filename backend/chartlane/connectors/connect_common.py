# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Shared helpers for the connection management API."""

import copy
import datetime as dt
import importlib
import re
from decimal import Decimal
from typing import Any, Dict, Iterable, List, Mapping, Optional

from pydantic import BaseModel, Field
from sqlglot import exp

from chartlane.connectors import registry
from chartlane.connectors.base import ConnectionSpec, Connector, ConnectorError
from chartlane.connectors.customsql import custom_sql_relation
from chartlane.connectors.identity_default import normalise_datasource_content  # noqa: F401
from chartlane.connectors.secrets import resolve_secret
from chartlane.identity import ViewerContext


class ConnectionIn(BaseModel):
    """Connection settings supplied by the connect API."""

    kind: str
    host: str = ""
    port: int = 0
    database: str = ""
    schema: str = ""
    user: str = ""
    password: str = ""
    secretRef: str = ""
    identity: str = "none"
    initialSql: str = ""
    options: Dict[str, Any] = Field(default_factory=dict)


KINDS: List[Dict[str, Any]] = [
    {
        "kind": "exasol",
        "label": "Exasol",
        "defaultPort": 8563,
        "fields": ["host", "port", "database", "schema"],
        "databaseLabel": "Database",
        "identity": ["none", "initial_sql"],
        "customSql": True,
        "needsCredentials": True,
    },
    {
        "kind": "trino",
        "label": "Trino",
        "defaultPort": 8080,
        "fields": ["host", "port", "database", "schema"],
        "databaseLabel": "Catalog",
        "identity": ["none", "impersonate"],
        "customSql": True,
        "needsCredentials": True,
    },
    {
        "kind": "mysql",
        "label": "MySQL",
        "defaultPort": 3306,
        "fields": ["host", "port", "database"],
        "databaseLabel": "Database",
        "identity": ["none", "initial_sql"],
        "customSql": True,
        "needsCredentials": True,
    },
    {
        "kind": "postgres",
        "label": "PostgreSQL",
        "defaultPort": 5432,
        "fields": ["host", "port", "database"],
        "databaseLabel": "Database",
        "identity": ["none", "initial_sql"],
        "customSql": True,
        "needsCredentials": True,
    },
    {
        "kind": "duckdb",
        "label": "DuckDB",
        "defaultPort": 0,
        "fields": ["database"],
        "databaseLabel": "Path",
        "identity": ["none"],
        "customSql": True,
        "needsCredentials": False,
    },
]

_CREDENTIALLESS_KINDS = frozenset(("fake", "duckdb"))
_URL_PASSWORD_RE = re.compile(
    r"(\b[a-z][a-z0-9+.-]*://[^\s/:@]+:)([^\s/@]+)(@)",
    re.IGNORECASE,
)
_PASSWORD_VALUE_RE = re.compile(
    r"(\b(?:password|passwd|pwd|passphrase|secret|token|api[_-]?key)\b"
    r"\s*[:=]\s*)(\"[^\"]*\"|'[^']*'|[^\s,;]+)",
    re.IGNORECASE,
)


def kinds_payload() -> List[Dict[str, Any]]:
    """Return the public connector metadata without sharing mutable state."""

    return copy.deepcopy(KINDS)


def spec_from(conn: ConnectionIn, secret_ref: str = "") -> ConnectionSpec:
    """Build a connection spec, optionally overriding its secret reference."""

    kind = conn.kind
    known_kinds = {item["kind"] for item in KINDS}
    known_kinds.add("fake")
    if kind not in known_kinds:
        raise ValueError("Unknown connector kind: %s" % kind)

    return ConnectionSpec(
        kind=kind,
        host=conn.host,
        port=conn.port,
        database=conn.database,
        schema=conn.schema,
        secret_ref=secret_ref or conn.secretRef,
        identity=conn.identity,
        initial_sql=conn.initialSql,
        options=dict(conn.options or {}),
    )


def create_connector(
    spec: ConnectionSpec,
    credentials: Optional[Mapping[str, str]] = None,
    viewer: Optional[ViewerContext] = None,
) -> Connector:
    """Create a connector from a spec and already-resolved credentials."""

    kind = spec.kind
    if kind not in registry._FACTORIES and kind in registry._LAZY_KINDS:
        # Connector modules register their factories when imported.
        importlib.import_module("chartlane.connectors.%s_conn" % kind)

    factory = registry._FACTORIES.get(kind)
    if factory is None:
        raise ConnectorError("Unknown connector kind: %s" % kind)
    return factory(spec, dict(credentials or {}), viewer)


def connector_for(
    conn: ConnectionIn, viewer: Optional[ViewerContext]
) -> Connector:
    """Construct a connector without storing transient credentials."""

    spec = spec_from(conn)
    credentials: Dict[str, str] = {}
    if conn.user or conn.password:
        credentials = {"user": conn.user, "password": conn.password}
    elif spec.secret_ref and spec.kind not in _CREDENTIALLESS_KINDS:
        credentials = resolve_secret(spec.secret_ref)

    return create_connector(spec, credentials, viewer)


def _quoted_table(table: str, dialect: str) -> str:
    table_text = table.strip()
    if not table_text:
        raise ValueError("table must be a non-empty identifier")

    if "." in table_text:
        schema, name = table_text.split(".", 1)
        schema = schema.strip()
        name = name.strip()
        if not schema or not name:
            raise ValueError("table name contains an empty identifier part")
        expression = exp.Table(
            this=exp.Identifier(this=name, quoted=True),
            db=exp.Identifier(this=schema, quoted=True),
        )
    else:
        expression = exp.Table(
            this=exp.Identifier(this=table_text, quoted=True)
        )

    return expression.sql(dialect=dialect)


def relation_for(
    dialect: str,
    table: str,
    custom_sql: str,
    parameters: Mapping[str, Any],
) -> str:
    """Build a safely quoted table relation or a custom SQL derived table."""

    has_table = bool(table and table.strip())
    has_custom_sql = bool(custom_sql and custom_sql.strip())
    if has_table == has_custom_sql:
        raise ValueError("exactly one of table or custom SQL is required")

    if has_custom_sql:
        # custom_sql_relation performs parameter substitution and raises
        # ParameterError (a ValueError) naming any missing parameter.
        return custom_sql_relation(custom_sql, parameters or {}, dialect)

    return _quoted_table(table, dialect)


def preview_sql(
    dialect: str,
    table: str,
    custom_sql: str,
    parameters: Mapping[str, Any],
    limit: int,
) -> str:
    """The statement for the data source page preview: `SELECT * FROM <relation> LIMIT n` in the database's own syntax.

    Custom SQL is native SQL of the database (it may contain @session_variables, quoting, hints): it is added AFTER the outer
    query is rendered (as a CTE, exactly like chartlane.data.run.RenderingEngine) and never goes through the DuckDB-to-dialect
    transpiler, which would corrupt it (MySQL's @viewer would become ABS(viewer))."""
    from chartlane.compiler.dialects import render
    from chartlane.connectors.customsql import substitute_parameters
    from chartlane.data.run import CUSTOM_SQL_NAME, RenderingEngine

    if not (custom_sql and custom_sql.strip()):
        return render("SELECT * FROM %s" % relation_for(dialect, table, "", parameters), dialect, limit=limit)
    if table and table.strip():
        raise ValueError("exactly one of table or custom SQL is required")
    native = substitute_parameters(custom_sql, parameters or {}, dialect)
    engine = RenderingEngine(None, dialect, custom_sql=native)
    outer = render("SELECT * FROM %s" % CUSTOM_SQL_NAME, dialect, limit=limit)
    return engine._wrap_custom_sql(outer)


def json_safe(value: Any) -> Any:
    """Convert a database value into a JSON-serializable value."""

    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (dt.datetime, dt.date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, bytes):
        return value.hex()
    return str(value)


def clean_error(
    exc: BaseException,
    conn: Optional[ConnectionIn] = None,
    secrets: Iterable[str] = (),
) -> str:
    """Redact credentials and secrets from an error and bound its length."""

    try:
        message = str(exc)
    except Exception:
        message = exc.__class__.__name__
    if not message:
        message = exc.__class__.__name__

    # Scrub structured credential forms even when the caller does not know
    # the secret value, then remove all explicitly supplied secret values.
    message = _URL_PASSWORD_RE.sub(r"\1[redacted]\3", message)
    message = _PASSWORD_VALUE_RE.sub(r"\1[redacted]", message)

    credentials = [str(value) for value in (secrets or ()) if value]
    if conn is not None:
        credentials.extend(
            value for value in (conn.password, conn.user) if value
        )
    # Longest-first avoids partially exposing overlapping credential values.
    for value in sorted(credentials, key=len, reverse=True):
        message = message.replace(value, "[redacted]")
    return message[:300]


__all__ = [
    "ConnectionIn",
    "KINDS",
    "kinds_payload",
    "spec_from",
    "create_connector",
    "connector_for",
    "relation_for",
    "json_safe",
    "clean_error",
]
