# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Engine entry point: run one sheet against any data source as a given viewer.

    run_sheet(workbook, sheet, datasource, viewer=None, parameter_values=None, selection=None,
              pools=None, extract_store=None) -> QueryResult dict (see contracts/api.md)

`datasource` describes where the data lives:
    {"id": "ds1", "kind": "trino|exasol|mysql|postgres|duckdb|fake|extract|store",
     "connection": {"host", "port", "database", "schema", "secret_ref", "options", "identity": "none|impersonate|initial_sql",
                    "initial_sql": "..."},            # connector kinds
     "table": "schema.table"  or  "custom_sql": "SELECT ... <Parameters.X> ...",
     "dialect": optional override}
  * connector kinds: queries run on a pooled connection of the VIEWER (impersonation / initial SQL happen in the pool);
  * "extract": the Parquet extract of data source `id` in `extract_store`;
  * "store": the legacy upload/connection registry of chartlane.data.store (the v0 behaviour).
The compiler always writes DuckDB-flavoured SQL; for every other dialect the SQL is rendered for the target database
(chartlane.compiler.dialects.render: exact median, integer division, null ordering ...) right before it is executed.
"""
import hashlib
import logging
import json
import threading
from typing import Any, Dict, List, Optional, Tuple

from chartlane.compiler.dialects import get_dialect, render
from chartlane.compiler.sheet import compile_sheet
from chartlane.connectors.base import ConnectionSpec
from chartlane.connectors.customsql import substitute_parameters
from chartlane.connectors.engine import resolve_query_timeout
from chartlane.connectors.pools import ViewerPools
from chartlane.connectors.registry import create_connector  # noqa: F401  (M9 instrumentation wraps this name)
from chartlane.data.engine import Engine
from chartlane.identity import ViewerContext

CONNECTOR_KINDS = ("trino", "exasol", "mysql", "postgres", "duckdb", "fake")
CUSTOM_SQL_NAME = "chartlane_custom_sql"      # CTE name the custom SQL is bound to (letters only: valid unquoted everywhere)

_POOLS: Dict[str, ViewerPools] = {}
_LOCK = threading.Lock()


# connectors report ChartLane type names; Engine.columns() speaks DuckDB type names
_DUCK_TYPES = {"integer": "BIGINT", "real": "DOUBLE", "string": "VARCHAR", "date": "DATE", "datetime": "TIMESTAMP", "boolean": "BOOLEAN"}


def _quote_duckdb(table: str) -> str:
    parts = [part.strip() for part in str(table).split(".")]
    if not table or any(not part for part in parts):
        raise ValueError("table is required (schema.table) when custom_sql is not given")
    return ".".join('"%s"' % part.replace('"', '""') for part in parts)


class RenderingEngine(Engine):
    """Compiler-facing engine (DuckDB dialect) that renders SQL for the target database when it executes."""

    dialect = "duckdb"

    def __init__(self, runner, target: str, table: Optional[str] = None, custom_sql: Optional[str] = None):
        self.runner = runner
        self.target = target
        self.custom_sql = custom_sql
        self.relation = CUSTOM_SQL_NAME if custom_sql else _quote_duckdb(table or "")

    def _text(self, sql: str) -> str:
        text = sql if self.target == "duckdb" else render(sql, self.target)
        return self._wrap_custom_sql(text)

    def _wrap_custom_sql(self, text: str) -> str:
        """Bind the (native, untouched) custom SQL as a CTE in front of an already rendered statement."""
        if self.custom_sql:
            cte = "%s AS (%s)" % (CUSTOM_SQL_NAME, self.custom_sql)
            if text.upper().startswith("WITH RECURSIVE "):
                text = "WITH RECURSIVE %s, %s" % (cte, text[len("WITH RECURSIVE "):])
            elif text.upper().startswith("WITH "):
                text = "WITH %s, %s" % (cte, text[len("WITH "):])
            else:
                text = "WITH %s %s" % (cte, text)
        return text

    def execute(self, sql: str) -> Tuple[List[str], List[list]]:
        result = self.runner.execute(self._text(sql))
        return result.columns, result.rows

    def columns(self) -> List[Tuple[str, str]]:
        # a zero-row query gives the column names and types without reading data
        result = self.runner.execute(self._text("SELECT * FROM %s WHERE 1 = 0" % self.relation))
        return [(name, _DUCK_TYPES.get(str(kind).lower(), kind)) for name, kind in zip(result.columns, result.types)]


class _PoolRunner:
    def __init__(
        self,
        pools: ViewerPools,
        viewer: Optional[ViewerContext],
        timeout: Optional[float] = None,
        cache_scope: Optional[tuple] = None,
    ):
        self.pools, self.viewer = pools, viewer
        self.timeout = timeout
        self.cache_scope = cache_scope

    def execute(self, sql: str, timeout: Optional[float] = None):
        cache = None
        key = None
        cache_metrics = None

        if self.cache_scope is not None:
            # These imports are deliberately local: pool versioning and metrics
            # can otherwise participate in connector/server import cycles.
            from chartlane.connectors import pool_versions, qcache
            from chartlane.ops import metrics as cache_metrics_module

            candidate = qcache.get_cache()
            if candidate.enabled:
                ds_id, identity, credentials = self.cache_scope
                cache = candidate
                cache_metrics = cache_metrics_module
                key = qcache.cache_key(
                    ds_id,
                    pool_versions.current_version(str(ds_id)),
                    sql,
                    self.viewer.username if self.viewer else None,
                    identity,
                    credentials,
                )
                cached = cache.get(key)
                if cached is not None:
                    cache_metrics.observe_query_cache(True)
                    return cached

        effective = resolve_query_timeout(
            configured=self.timeout,
            requested=timeout,
        )
        if effective is None:
            result = self.pools.run(self.viewer, sql)
        else:
            result = self.pools.run(self.viewer, sql, timeout=effective)

        # Reaching this point means execution succeeded; exceptions are never cached.
        if cache is not None:
            cache.set(key, result)
            cache_metrics.observe_query_cache(False)
        return result


def _spec(datasource: dict) -> ConnectionSpec:
    connection = dict(datasource.get("connection") or {})
    connection["kind"] = datasource["kind"]
    identity = connection.get("identity")
    if identity is None or (isinstance(identity, str) and not identity.strip()):
        # Legacy rows stored before identity was normalised at save time: treat as the service account.
        if "identity" in connection:
            logging.getLogger(__name__).warning(
                "data source %s has an empty connection identity; using 'none' (re-save it to fix the stored value)",
                datasource.get("id"),
            )
        connection["identity"] = "none"
    elif identity not in ("none", "impersonate", "initial_sql"):
        from chartlane.connectors.base import ConnectorError

        raise ConnectorError(
            "Data source %s has an unknown connection identity %r: allowed values are none, impersonate, initial_sql"
            % (datasource.get("id") or datasource.get("name") or "?", identity)
        )
    allowed = {"kind", "host", "port", "database", "schema", "secret_ref", "options", "identity", "initial_sql"}  # "credentials" is read by factory_for
    return ConnectionSpec(**{key: value for key, value in connection.items() if key in allowed})


def get_pools(datasource: dict) -> ViewerPools:
    """The shared per-viewer connection pools of a connector data source.

    Cached by id, connection and the repository version stamp of the data source: a credential change or a new
    revision made through another pod bumps the stamp, so this pod drops (and closes) its older pools too.
    """
    from chartlane.connectors.pool_versions import current_version

    ds_id = str(datasource.get("id"))
    prefix = ds_id + ":"
    key = "%s%s:%d" % (
        prefix,
        hashlib.sha1(json.dumps(datasource.get("connection") or {}, sort_keys=True, default=str).encode()).hexdigest(),
        current_version(ds_id),
    )
    stale = []
    with _LOCK:
        pools = _POOLS.get(key)
        if pools is None:
            from chartlane.connectors.viewer_credentials import factory_for

            stale = [_POOLS.pop(k) for k in [k for k in _POOLS if k.startswith(prefix)]]
            if (datasource.get("connection") or {}).get("credentials", "embedded") == "prompt":
                from chartlane.connectors.viewer_credentials import _PromptPools, _datasource_key

                pools = _PromptPools(_spec(datasource), factory_for(datasource))  # always per viewer
                pools._viewer_datasource_key = _datasource_key(datasource)
            else:
                pools = ViewerPools(_spec(datasource), factory_for(datasource))
            _POOLS[key] = pools
    for old in stale:
        old.close()
    return pools


def close_pools() -> None:
    with _LOCK:
        for pools in _POOLS.values():
            pools.close()
        _POOLS.clear()


def _parameters(workbook: dict, parameter_values: Optional[dict]) -> Dict[str, Any]:
    values = {p["name"]: p.get("value") for p in (workbook.get("parameters") or []) if isinstance(p, dict) and "name" in p}
    values.update(parameter_values or {})
    return values


def build_engine(workbook: dict, datasource: dict, viewer: Optional[ViewerContext] = None,
                 parameter_values: Optional[dict] = None, pools: Optional[ViewerPools] = None, extract_store: Any = None) -> Engine:
    kind = datasource.get("kind")
    if datasource.get("_runner") is not None:
        # a federated data source (cross-connection model): its tables were loaded into an in-memory DuckDB (see run_sheet)
        from chartlane.data.model_engine import model_custom_sql

        local = datasource["_runner"]
        return RenderingEngine(local, "duckdb", custom_sql=model_custom_sql(datasource, local, "duckdb"))
    if kind == "store":
        from chartlane.data.store import get_engine

        return get_engine(datasource["id"])
    if kind == "extract":
        from chartlane.extracts.select import open_extract_engine

        if extract_store is None:
            raise ValueError("an extract data source needs an extract_store")
        return open_extract_engine(extract_store, datasource["id"])
    if not isinstance(kind, str) or not kind:
        raise ValueError("unknown data source kind: %r" % (kind,))
    if datasource.get("mode") == "extract" and extract_store is not None and datasource.get("id"):
        # The Live/Extract toggle: with an extract on disk the source is served from it (refresh it to see new data)
        try:
            has_extract = bool(extract_store.exists(str(datasource["id"])))
        except Exception:
            has_extract = False
        if has_extract:
            from chartlane.extracts.select import open_extract_engine

            return open_extract_engine(extract_store, str(datasource["id"]))
    if kind not in CONNECTOR_KINDS and not datasource.get("dialect"):
        raise ValueError("unknown data source kind: %r" % (kind,))

    # Capture the top-level setting before constructing the pool factory. The
    # timeout belongs to the query runner, not to the shared connection pool.
    configured_timeout = datasource.get("timeout_seconds")

    # Runtime-registered connector kinds are supported when they declare the
    # dialect used to render their SQL. The connector factory validates the kind.
    target = get_dialect(datasource.get("dialect") or ("duckdb" if kind == "fake" else kind))
    custom = datasource.get("custom_sql")
    if custom:
        custom = substitute_parameters(custom, _parameters(workbook, parameter_values), target)

    connection = datasource.get("connection") or {}
    identity = connection.get("identity")
    if identity is None or (isinstance(identity, str) and not identity.strip()):
        identity = "none"
    credentials = connection.get("credentials")
    if credentials is None or (isinstance(credentials, str) and not credentials.strip()):
        credentials = "embedded"
    cache_scope = (datasource.get("id"), identity, credentials)

    runner = _PoolRunner(
        pools or get_pools(datasource),
        viewer,
        timeout=configured_timeout,
        cache_scope=cache_scope,
    )
    if not custom and isinstance(datasource.get("model"), dict):
        # a data source model (Sheet Spec v0.4): the logical table's joins / unions are the relation the sheet runs on
        from chartlane.data.model_engine import model_custom_sql

        custom = model_custom_sql(datasource, runner, target)
    return RenderingEngine(runner, target, table=datasource.get("table"), custom_sql=custom)


def federate(datasource: dict, viewer: Optional[ViewerContext] = None, pools: Optional[ViewerPools] = None) -> dict:
    """The data source with its model's tables loaded into an in-memory DuckDB (`_runner`); kind becomes duckdb."""
    from chartlane.data.federation import load_federation

    def runner_for(table: dict):
        kind = table.get("kind") or datasource["kind"]
        part = {"id": "%s:%s" % (datasource.get("id"), table.get("id")), "kind": kind,
                "connection": table.get("connection") or datasource.get("connection") or {}}
        dialect = get_dialect(table.get("dialect") or ("duckdb" if kind == "fake" else kind))
        return _PoolRunner(get_pools(part), viewer, timeout=datasource.get("timeout_seconds")), dialect

    runner, local_model = load_federation(datasource, runner_for)
    return dict(datasource, kind="duckdb", model=local_model, _runner=runner)


def run_sheet(workbook: dict, sheet: dict, datasource: dict, viewer: Optional[ViewerContext] = None,
              parameter_values: Optional[dict] = None, selection: Optional[dict] = None,
              pools: Optional[ViewerPools] = None, extract_store: Any = None, datasources: Optional[Dict[str, dict]] = None) -> dict:
    """Compile one sheet and run it on `datasource` as `viewer`; returns the QueryResult dict.

    `datasources` maps data source ids to their full definitions: needed for data blending (sheet['blend']), where the
    secondaries are other data sources."""
    from chartlane.data.federation import is_federated

    if isinstance(datasource.get("model"), dict) and is_federated(datasource):
        # cross-connection joins / relationships: every table is read once into an in-memory DuckDB, the model runs there
        local = federate(datasource, viewer, pools)
        try:
            return run_sheet(workbook, sheet, local, viewer, parameter_values, selection, pools, extract_store, datasources)
        finally:
            local["_runner"].close()
    if sheet.get("blend"):
        from chartlane.data.blend import run_blend_sheet

        known = dict(datasources or {})
        known.setdefault(str(datasource.get("id")), datasource)

        def run_one(datasource_id, sub_sheet):
            target = known.get(str(datasource_id))
            if target is None:
                raise ValueError("blending: unknown data source %r (pass it in `datasources`)" % (datasource_id,))
            sub = dict(sub_sheet, datasource=datasource_id)
            sub.pop("blend", None)
            return run_sheet(workbook, sub, target, viewer, parameter_values, selection, pools, extract_store, known)

        return run_blend_sheet(workbook, sheet, run_one)
    engine = build_engine(workbook, datasource, viewer, parameter_values, pools, extract_store)
    model = datasource.get("model")
    if isinstance(model, dict) and model.get("relationships") and isinstance(engine, RenderingEngine):
        # Relationships (Sheet Spec v0.4): a sheet on one logical table runs on that table; a sheet over several joins only
        # the tables it uses and aggregates each measure table at the view's level (no duplicated measures)
        from chartlane.data.rel_graph import field_sources, tables_used
        from chartlane.data.relationships import run_relationship_sheet

        sources = field_sources(datasource, engine.runner, engine.target)
        used = tables_used(sheet, sources)
        if len(used) > 1:
            def run_one(sub_sheet, custom_sql):
                one = RenderingEngine(engine.runner, engine.target, custom_sql=custom_sql)
                return compile_sheet(workbook, sub_sheet, parameter_values=parameter_values, selection=selection, engine=one, viewer=viewer)

            return run_relationship_sheet(workbook, sheet, datasource, engine.runner, engine.target, run_one)
        if len(used) == 1 and used[0] != (datasource.get("logical") or model["logical"][0]["id"]):
            engine = build_engine(workbook, dict(datasource, logical=used[0]), viewer, parameter_values, pools, extract_store)
    return compile_sheet(workbook, sheet, parameter_values=parameter_values, selection=selection, engine=engine, viewer=viewer)


__all__ = ["RenderingEngine", "build_engine", "close_pools", "create_connector", "get_pools", "run_sheet"]
