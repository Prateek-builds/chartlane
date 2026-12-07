# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Adapt connector query execution to the compiler's data engine interface."""

import math
import os
from typing import Any, List, Optional, Tuple

from chartlane.connectors.customsql import custom_sql_relation
from chartlane.data.engine import Engine


__all__ = ["ConnectorEngine", "build_engine", "resolve_query_timeout"]


def _positive_timeout(value: Any) -> Optional[float]:
    try:
        seconds = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(seconds) or seconds <= 0:
        return None
    return seconds


def _environment_timeout() -> Optional[float]:
    raw = os.environ.get("CHARTLANE_QUERY_TIMEOUT_SECONDS")
    if raw is None:
        return 120.0
    try:
        seconds = float(raw)
    except (TypeError, ValueError, OverflowError):
        return 120.0
    if not math.isfinite(seconds):
        return 120.0
    return seconds if seconds > 0 else None


def resolve_query_timeout(
    configured: Optional[float] = None,
    requested: Optional[float] = None,
) -> Optional[float]:
    """Resolve an execution timeout, returning ``None`` for no timeout.

    An explicit request wins over the data source configuration. If neither is
    supplied, the environment default is used. Non-positive values disable the
    timeout rather than being passed to connectors as an immediate deadline.
    """
    if requested is not None:
        return _positive_timeout(requested)
    if configured is not None:
        return _positive_timeout(configured)
    return _environment_timeout()


class ConnectorEngine(Engine):
    """Run compiler-generated SQL through a connector-like query runner."""

    def __init__(self, runner, dialect, relation, columns=None):
        self.runner = runner
        self.dialect = dialect
        self.relation = relation
        self._columns = columns

    def execute(self, sql: str) -> Tuple[List[str], List[list]]:
        result = self.runner.execute(sql)
        return result.columns, result.rows

    def columns(self) -> List[Tuple[str, str]]:
        if self._columns is not None:
            return list(self._columns)

        # A zero-row query obtains result metadata without requiring a
        # dialect-specific DESCRIBE statement or reading any table data.
        result = self.runner.execute(
            "SELECT * FROM %s WHERE 1=0" % self.relation
        )
        return list(zip(result.columns, result.types))


class _PoolRunner:
    """Connector-compatible runner bound to one viewer and pool."""

    def __init__(self, pools, viewer, timeout: Optional[float] = None):
        self.pools = pools
        self.viewer = viewer
        self.timeout = timeout

    def execute(self, sql: str, timeout: Optional[float] = None):
        # Identity validation and initial SQL happen when the pool acquires a
        # connection, not while the engine is being constructed.
        effective = resolve_query_timeout(
            configured=self.timeout,
            requested=timeout,
        )
        if effective is None:
            return self.pools.run(self.viewer, sql)
        return self.pools.run(self.viewer, sql, timeout=effective)


def _quote_table(table, dialect: str) -> str:
    if not isinstance(table, str) or not table.strip():
        raise ValueError("table is required when custom_sql is not provided")

    quote = "`" if str(dialect).lower() == "mysql" else '"'
    parts = [part.strip() for part in table.strip().split(".")]
    if any(not part for part in parts):
        raise ValueError("table name contains an empty identifier part")

    return ".".join(
        quote + part.replace(quote, quote + quote) + quote for part in parts
    )


def build_engine(
    spec,
    pools,
    viewer,
    dialect,
    table=None,
    custom_sql=None,
    parameters=None,
) -> ConnectorEngine:
    """Build an engine whose queries always run as ``viewer`` through ``pools``."""
    if custom_sql is not None:
        relation = custom_sql_relation(custom_sql, parameters or {}, dialect)
    else:
        relation = _quote_table(table, dialect)

    if isinstance(spec, dict):
        timeout = spec.get("timeout_seconds")
    else:
        timeout = getattr(spec, "timeout_seconds", None)

    # The connection spec is otherwise embodied by the configured pools. Keeping
    # the runner lazy ensures IdentityRequired is raised by execute(), never here.
    runner = _PoolRunner(pools, viewer, timeout=timeout)
    return ConnectorEngine(runner, dialect, relation)
