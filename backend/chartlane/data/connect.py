# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Live external data sources and extraction into DuckDB.

SQLAlchemy imports DB drivers only when an engine is created.  DuckDB sources
are deliberately handled through the ``duckdb`` module itself so that the
optional ``duckdb-engine`` SQLAlchemy dialect is not required.
"""
import os
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

import sqlalchemy as sa
from sqlalchemy import text
from sqlalchemy.exc import NoSuchModuleError

from chartlane.data.engine import Engine

try:
    from chartlane.data.filelock import retry_on_conflict
except ImportError:
    # Keep DuckDB sources usable in deployments that predate filelock.py.
    def retry_on_conflict(operation: Callable[[], Any]) -> Any:
        """Retry short-lived database file-lock conflicts."""
        deadline = time.monotonic() + 5.0
        while True:
            try:
                return operation()
            except Exception as exc:
                message = str(exc).lower()
                is_conflict = (
                    "conflict" in message
                    or "could not set lock" in message
                    or "database is locked" in message
                )
                if not is_conflict or time.monotonic() >= deadline:
                    raise
                time.sleep(0.05)

from .connect_names import _identifier_parts, _quote_table
from .connect_types import (
    _map_dbapi_type,
    _map_python_class,
    _map_python_value,
    _map_sqlalchemy_type,
    _map_type_name,
)


_PREFIXES = {
    "postgres": "postgresql://",
    "mysql": "mysql+pymysql://",
    "trino": "trino://",
    "duckdb": "duckdb:///",
    "sqlite": "sqlite:///",
}
_DRIVERS = {
    "postgres": "psycopg2",
    "mysql": "pymysql",
    "trino": "trino",
    "duckdb": "duckdb",
    "sqlite": "sqlite3",
}
_KIND_ALIASES = {"postgresql": "postgres", "sqlite3": "sqlite"}


class SQLAlchemyEngine(Engine):
    """An Engine backed by SQLAlchemy, or by a native DuckDB connection."""

    def __init__(
        self,
        sa_engine: Any,
        relation: str,
        dialect: str = "sqlite",
        table: Optional[str] = None,
        duckdb_connection: Any = None,
    ) -> None:
        self.sa_engine = sa_engine
        # ``engine`` is a convenient public alias; ``sa_engine`` is retained
        # explicitly for callers that need SQLAlchemy inspection or disposal.
        self.engine = sa_engine
        self.relation = relation
        self.dialect = dialect
        self._table = table
        self._duckdb_connection = duckdb_connection
        self.con = duckdb_connection

    def execute(self, sql: str) -> Tuple[List[str], List[list]]:
        if self._duckdb_connection is not None:
            cursor = self._duckdb_connection.execute(sql)
            description = cursor.description or []
            columns = [str(item[0]) for item in description]
            return columns, [list(row) for row in cursor.fetchall()]

        with self.sa_engine.connect() as connection:
            result = connection.execute(text(sql))
            columns = [str(key) for key in result.keys()]
            return columns, [list(row) for row in result.fetchall()]

    def columns(self) -> List[Tuple[str, str]]:
        """Return relation columns using a zero-row query for metadata."""
        limit_sql = "SELECT * FROM %s LIMIT 0" % self.relation

        if self._duckdb_connection is not None:
            cursor = self._duckdb_connection.execute(limit_sql)
            description = cursor.description or []
            names = [str(item[0]) for item in description]
            mapped = [
                _map_dbapi_type(
                    item[1] if len(item) > 1 else None, self.dialect
                )
                for item in description
            ]

            # Some DuckDB versions do not expose useful type codes in the
            # DBAPI description. DESCRIBE supplies the same metadata there.
            if any(type_name is None for type_name in mapped):
                try:
                    described = self._duckdb_connection.execute(
                        "DESCRIBE SELECT * FROM %s" % self.relation
                    ).fetchall()
                except Exception:
                    described = []
                for index in range(min(len(mapped), len(described))):
                    if mapped[index] is None and len(described[index]) > 1:
                        mapped[index] = _map_type_name(str(described[index][1]))

            return [
                (name, mapped[index] or "VARCHAR")
                for index, name in enumerate(names)
            ]

        with self.sa_engine.connect() as connection:
            result = connection.execute(text(limit_sql))
            names = [str(key) for key in result.keys()]
            cursor = getattr(result, "cursor", None)
            description = getattr(cursor, "description", None) or []
            inspected = self._inspected_types()

            mapped: List[Optional[str]] = []
            missing: List[int] = []
            for index, name in enumerate(names):
                column_type = inspected.get(name)
                if column_type is None:
                    column_type = inspected.get(name.lower())

                type_name = _map_sqlalchemy_type(column_type)
                if type_name is None and index < len(description):
                    item = description[index]
                    type_code = item[1] if len(item) > 1 else None
                    type_name = _map_dbapi_type(type_code, self.dialect)

                mapped.append(type_name)
                if type_name is None:
                    missing.append(index)

            # Textual SQL on SQLite, in particular, has no DBAPI type codes.
            # A single-row sample provides a useful fallback for SQL relations;
            # table relations normally obtain their types from the inspector.
            if missing:
                try:
                    sample = connection.execute(
                        text("SELECT * FROM %s LIMIT 1" % self.relation)
                    ).fetchone()
                except Exception:
                    sample = None
                if sample is not None:
                    for index in missing:
                        if index < len(sample):
                            inferred = _map_python_value(sample[index])
                            if inferred is not None:
                                mapped[index] = inferred

            return [
                (name, mapped[index] or "VARCHAR")
                for index, name in enumerate(names)
            ]

    def _inspected_types(self) -> Dict[str, Any]:
        if not self._table or self.sa_engine is None:
            return {}
        try:
            parts = _identifier_parts(self._table)
            table_name = parts[-1]
            schema = ".".join(parts[:-1]) if len(parts) > 1 else None
            inspector = sa.inspect(self.sa_engine)
            reflected = inspector.get_columns(table_name, schema=schema)
        except Exception:
            # The zero-row query and DBAPI description remain valid fallbacks
            # for views, dialects without reflection, and unusual identifiers.
            return {}

        result: Dict[str, Any] = {}
        for column in reflected:
            name = str(column["name"])
            result[name] = column.get("type")
            result.setdefault(name.lower(), column.get("type"))
        return result


def _create_sqlalchemy_engine(kind: str, url: str) -> Any:
    try:
        return sa.create_engine(url)
    except NoSuchModuleError as exc:
        raise ValueError("driver %s not installed" % _DRIVERS[kind]) from exc
    except ImportError as exc:
        driver = getattr(exc, "name", None) or _DRIVERS[kind]
        driver = str(driver).split(".")[0]
        raise ValueError("driver %s not installed" % driver) from exc


def _duckdb_path(url: str) -> str:
    if "://" not in url:
        return url
    scheme, remainder = url.split("://", 1)
    if scheme.lower() != "duckdb":
        raise ValueError("a duckdb source URL must use the duckdb:// scheme")
    if remainder in ("", ":memory:", "/:memory:"):
        return ":memory:"
    # Accept both duckdb:///absolute/path and duckdb:////absolute/path.
    if remainder.startswith("//"):
        remainder = remainder[1:]
    return remainder


def make_engine(
    kind: str,
    url: str,
    table: Optional[str] = None,
    sql: Optional[str] = None,
) -> SQLAlchemyEngine:
    """Create a live engine for a supported external data source."""
    if not isinstance(kind, str):
        raise ValueError("connection kind must be a string")
    normalised = kind.strip().lower()
    normalised = _KIND_ALIASES.get(normalised, normalised)
    if normalised not in _PREFIXES:
        raise ValueError("unsupported connection kind: %s" % kind)
    if url is None or not str(url).strip():
        raise ValueError("connection URL must not be empty")
    raw_url = str(url)

    source_table: Optional[str] = None
    if sql is not None and str(sql).strip():
        statement = str(sql).strip()
        while statement.endswith(";"):
            statement = statement[:-1].rstrip()
        if not statement:
            raise ValueError("SQL relation must not be empty")
        relation = "(%s) AS t" % statement
    elif table is not None and str(table).strip():
        source_table = str(table)
        relation = _quote_table(source_table, normalised)
    else:
        raise ValueError("either table or sql is required")

    if normalised == "duckdb":
        try:
            import duckdb
        except ImportError as exc:
            raise ValueError("driver duckdb not installed") from exc
        path = _duckdb_path(raw_url)
        if path != ":memory:" and os.path.exists(path):
            connection = retry_on_conflict(
                lambda: duckdb.connect(path, read_only=True)
            )
        else:
            connection = retry_on_conflict(lambda: duckdb.connect(path))
        return SQLAlchemyEngine(
            connection,
            relation,
            normalised,
            table=source_table,
            duckdb_connection=connection,
        )

    sqlalchemy_url = (
        raw_url if "://" in raw_url else _PREFIXES[normalised] + raw_url
    )
    sa_engine = _create_sqlalchemy_engine(normalised, sqlalchemy_url)
    return SQLAlchemyEngine(
        sa_engine, relation, normalised, table=source_table
    )


def extract(
    engine: SQLAlchemyEngine, con: Any, name: Optional[str] = None
) -> List[str]:
    """Copy a live relation into a DuckDB table and return its column names.

    The normal call is ``extract(engine, duckdb_connection, table_name)``.
    Accepting the connection and table name in the opposite order as well keeps
    the helper convenient for keyword-oriented callers.
    """
    if isinstance(con, str) and name is not None and not isinstance(name, str):
        con, name = name, con

    if name is None and isinstance(con, str):
        target = getattr(engine, "extract_con", None)
        if target is None:
            target = getattr(engine, "con", None)
        if target is not None:
            con, name = target, con

    if name is None:
        raise TypeError("extract() requires a DuckDB connection and a table name")
    if not isinstance(name, str) or not name.strip():
        raise ValueError("extract table name must not be empty")
    if not hasattr(con, "register") or not hasattr(con, "execute"):
        raise TypeError("con must be a DuckDB connection")

    import pandas as pd

    columns, rows = engine.execute("SELECT * FROM %s" % engine.relation)
    frame = pd.DataFrame(rows, columns=columns)
    temporary_name = "__chartlane_extract_%x_%x" % (id(engine), id(con))
    target_relation = _quote_table(name, "duckdb")
    temporary_relation = _quote_table(temporary_name, "duckdb")

    con.register(temporary_name, frame)
    try:
        con.execute(
            "CREATE OR REPLACE TABLE %s AS SELECT * FROM %s"
            % (target_relation, temporary_relation)
        )
    finally:
        con.unregister(temporary_name)
    return list(columns)
