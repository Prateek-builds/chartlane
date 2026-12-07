# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""A data source made from a query over another stored data source (Custom SQL, Pivot on the Data Source page).

The query reads the parent's relation (see ``relation_of``); its rows are copied into a new Parquet-backed extract, like a
connection extract, so the new source works everywhere a stored source does."""
from typing import Any, Dict, List, Tuple

from chartlane.data.connect import extract as _extract_connection
from chartlane.data.engine import DuckDBEngine, Engine

from .store_ids import _free_identity
from .store_registry import _find_record, _public, _read_registry, _write_registry
from .store_tables import drop_table, publish_table, scratch, table_exists, writer_lock


class _QueryEngine(Engine):
    """The parent's engine seen through a query: ``SELECT * FROM <relation>`` returns the query's rows."""

    def __init__(self, parent: Engine, sql: str) -> None:
        self.parent = parent
        self.relation = "(%s) AS q" % sql

    def execute(self, sql: str) -> Tuple[List[str], List[list]]:
        return self.parent.execute(sql)


def _parent_record(parent_id: str) -> Dict[str, Any]:
    from chartlane.data.store import get_datasource

    record = get_datasource(parent_id)
    if record.get("kind") != "extract" or not record.get("table"):
        raise ValueError("Custom SQL on the data source page needs a stored (extract) data source; use the connection's own Custom SQL instead")
    return record


def _sandbox(parent_id: str) -> DuckDBEngine:
    """A throw-away DuckDB that holds only the parent's table and cannot touch the server.

    The query runs on a fresh in-memory database: no other data source's table exists there, and external access (files,
    HTTP, other databases, extension loading) is switched off after the parent's Parquet file is allow-listed, with the
    configuration locked. Static checks in ``check_query`` are the first line; this is the second."""
    import duckdb

    from .store_tables import table_path
    from .store_util import _sql_literal

    record = _parent_record(parent_id)
    path = table_path(record["table"])
    if not path.is_file():
        raise KeyError(parent_id)
    quoted = '"%s"' % str(record["table"]).replace('"', '""')
    con = duckdb.connect(":memory:")
    con.execute("CREATE VIEW %s AS SELECT * FROM read_parquet(%s)" % (quoted, _sql_literal(path)))
    con.execute("SET allowed_paths=[%s]" % _sql_literal(path))
    con.execute("SET enable_external_access=false")
    con.execute("SET autoinstall_known_extensions=false")
    con.execute("SET autoload_known_extensions=false")
    con.execute("SET lock_configuration=true")
    return DuckDBEngine(con, quoted)


_FORBIDDEN_FUNCTIONS = {
    "glob", "getenv", "current_setting", "query", "query_table", "sniff_csv", "load_extension", "install_extension",
    "list_files", "current_database", "current_schema", "current_schemas", "version", "pg_read_file", "which_secret",
}
_FORBIDDEN_PREFIXES = ("read_", "duckdb_", "pragma_", "pg_", "iceberg_", "delta_", "parquet_", "sqlite_", "postgres_", "mysql_", "json_each", "write_")


def _function_names(node: Any) -> List[str]:
    from sqlglot import exp

    names: List[str] = []
    for func in node.find_all(exp.Func):
        if isinstance(func, exp.Anonymous):
            names.append(str(func.name).lower())
        else:
            names.append(str(func.sql_name()).lower())
    return names


def check_query(sql: str, relation: str = "") -> str:
    """The query without a trailing semicolon, or a ValueError.

    It must be one SELECT (or WITH ... SELECT) that only reads ``relation`` (or a CTE it defines): no table functions or
    string-literal files in FROM, no schema-qualified names, and no file, environment or system functions."""
    import sqlglot
    from sqlglot import exp

    text = str(sql or "").strip().rstrip(";").strip()
    if not text:
        raise ValueError("the SQL query is empty")
    try:
        statements = [s for s in sqlglot.parse(text, read="duckdb") if s is not None]
    except Exception as error:
        raise ValueError("the SQL query could not be read: %s" % error) from error
    if len(statements) != 1 or not isinstance(statements[0], exp.Query):
        raise ValueError("a custom SQL query must be a single SELECT statement")
    tree = statements[0]

    allowed = {relation.strip('"').lower()} if relation else set()
    ctes = {str(cte.alias).lower() for cte in tree.find_all(exp.CTE)}
    for table in tree.find_all(exp.Table):
        if not isinstance(table.this, exp.Identifier) or table.args.get("db") or table.args.get("catalog"):
            raise ValueError("only the data source's own table can be read: table functions, files and qualified names are not allowed")
        name = str(table.name).lower()
        if relation and name not in allowed and name not in ctes:
            raise ValueError("only the data source's own table can be read, not %s" % table.name)
    for name in _function_names(tree):
        if name in _FORBIDDEN_FUNCTIONS or name.startswith(_FORBIDDEN_PREFIXES):
            raise ValueError("the function %s is not allowed in a custom SQL query" % name)
    return text


def relation_of(parent_id: str) -> str:
    """The FROM-able name of the data source's table, for the query to read."""
    return _parent_record_relation(parent_id)


def _parent_record_relation(parent_id: str) -> str:
    return '"%s"' % str(_parent_record(parent_id)["table"]).replace('"', '""')


def preview_query(parent_id: str, sql: str, limit: int = 100) -> Dict[str, Any]:
    """The first rows and columns of the query, without saving anything."""
    import time

    engine = _sandbox(parent_id)
    try:
        text = check_query(sql, engine.relation)
        started = time.time()
        columns, rows = engine.execute("SELECT * FROM (%s) AS q LIMIT %d" % (text, int(limit) + 1))
        types = _types(engine, text)
        return {
            "columns": [{"name": name, "type": types.get(name, "VARCHAR")} for name in columns],
            "rows": rows[: int(limit)],
            "truncated": len(rows) > int(limit),
            "ms": int((time.time() - started) * 1000),
        }
    finally:
        engine.con.close()


def _types(engine: Engine, text: str) -> Dict[str, str]:
    try:
        _, described = engine.execute("DESCRIBE SELECT * FROM (%s) AS q" % text)
        return {str(row[0]): str(row[1]) for row in described}
    except Exception:
        return {}


def add_derived(parent_id: str, sql: str, name: str) -> Dict[str, Any]:
    """Run the query over the parent and register its rows as a new extract data source."""
    display_name = str(name or "").strip() or "Custom SQL Query"
    sandbox = _sandbox(parent_id)
    try:
        text = check_query(sql, sandbox.relation)
        engine = _QueryEngine(sandbox, text)
        source = {"type": "derived", "parent": parent_id, "sql": text}
        return _register(engine, source, parent_id, display_name)
    finally:
        sandbox.con.close()


def _register(engine: Engine, source: Dict[str, Any], parent_id: str, display_name: str) -> Dict[str, Any]:
    with writer_lock():
        records = _read_registry()
        if _find_record(records, parent_id) is None:
            raise KeyError(parent_id)
        datasource_id, table_name = _free_identity(display_name, records)
        is_new_table = not table_exists(table_name)
        with scratch() as cursor:
            _extract_connection(engine, cursor, table_name)
            rows = publish_table(cursor, table_name)
        record = {
            "id": datasource_id,
            "name": display_name,
            "kind": "extract",
            "table": table_name,
            "rows": rows,
            "source": source,
        }
        records.append(record)
        try:
            _write_registry(records)
        except Exception:
            if is_new_table:
                try:
                    drop_table(table_name)
                except Exception:
                    pass
            raise
        return _public(record)


def refresh_derived(source: Dict[str, Any], table_name: str) -> int:
    """Re-run a derived source's query over its parent and republish its table."""
    sandbox = _sandbox(str(source.get("parent")))
    try:
        engine = _QueryEngine(sandbox, check_query(str(source.get("sql")), sandbox.relation))
        with scratch() as cursor:
            _extract_connection(engine, cursor, table_name)
            return publish_table(cursor, table_name)
    finally:
        sandbox.con.close()
