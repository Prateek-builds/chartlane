# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""final-16 live check: eight sheet shapes run on every reachable database and give DuckDB's answer.

Each database gets the same ten literal rows through custom SQL (no DDL). Skipped per database when it is not reachable:
  CHARTLANE_TEST_POSTGRES_URL (default postgresql://chartlane:chartlane@localhost:5433/chartlane)
  CHARTLANE_TEST_TRINO_URL    (default http://localhost:8080; catalog tpch, schema tiny)
  CHARTLANE_TEST_MYSQL_URL    mysql://user:password@host:3306/database
  CHARTLANE_TEST_EXASOL_URL   exasol://user:password@host:8563
"""
import os
import urllib.parse

import duckdb
import pytest

from chartlane.compiler.sheet import compile_sheet
from chartlane.connectors.base import QueryResult
from chartlane.data.engine import DuckDBEngine
from chartlane.data.run import RenderingEngine

from tests.compiler.shapes import COLUMNS, ROWS, TYPES, shapes, wb

CHARTLANE_TYPES = {"BIGINT": "integer", "VARCHAR": "string", "DOUBLE": "real", "DATE": "date"}


def _quote(dialect, name):
    return "`%s`" % name if dialect == "mysql" else '"%s"' % name


# the type name of a typed NULL literal per database (MySQL's CAST accepts only CHAR / SIGNED / DOUBLE / DATE ...)
_NULL_TYPES = {
    "default": {"VARCHAR": "VARCHAR(50)", "DOUBLE": "DOUBLE", "BIGINT": "BIGINT", "DATE": "DATE"},
    "postgres": {"VARCHAR": "VARCHAR(50)", "DOUBLE": "DOUBLE PRECISION", "BIGINT": "BIGINT", "DATE": "DATE"},
    "mysql": {"VARCHAR": "CHAR(50)", "DOUBLE": "DOUBLE", "BIGINT": "SIGNED", "DATE": "DATE"},
}


def custom_sql(dialect):
    def literal(value, column):
        if value is None:
            return "CAST(NULL AS %s)" % _NULL_TYPES.get(dialect, _NULL_TYPES["default"])[TYPES[column]]
        if TYPES[column] == "VARCHAR":
            return "'%s'" % value
        if TYPES[column] == "DATE":
            return "DATE '%s'" % value
        if dialect == "mysql" and TYPES[column] == "DOUBLE":
            return "CAST(%r AS DOUBLE)" % value      # a bare 100.5 is DECIMAL in MySQL: AVG/SUM would round differently from DuckDB's DOUBLE
        return repr(value)
    selects = []
    for row in ROWS:
        cells = ["%s AS %s" % (literal(v, c), _quote(dialect, c)) for v, c in zip(row, COLUMNS)]
        selects.append("SELECT " + ", ".join(cells) + (" FROM DUAL" if dialect == "exasol" else ""))
    return " UNION ALL ".join(selects)


class _Runner:
    """Runs rendered SQL through a DB-API cursor; the zero-row column probe is answered from the known schema."""

    def __init__(self, run):
        self.run = run

    def execute(self, text):
        if "1 = 0" in text:
            return QueryResult(columns=list(COLUMNS), types=[CHARTLANE_TYPES[TYPES[c]] for c in COLUMNS], rows=[])
        columns, rows = self.run(text)
        return QueryResult(columns=columns, types=["string"] * len(columns), rows=rows)


def _postgres():
    import psycopg2
    url = os.environ.get("CHARTLANE_TEST_POSTGRES_URL", "postgresql://chartlane:chartlane@localhost:5433/chartlane")
    con = psycopg2.connect(url, connect_timeout=2)
    con.autocommit = True      # one failing statement must not poison the connection for the cases that follow

    def run(text):
        cur = con.cursor()
        cur.execute(text)
        return [d[0] for d in cur.description], [list(r) for r in cur.fetchall()]
    return run


def _trino():
    from trino import dbapi
    u = urllib.parse.urlparse(os.environ.get("CHARTLANE_TEST_TRINO_URL", "http://localhost:8080"))
    con = dbapi.connect(host=u.hostname, port=u.port or 8080, user="chartlane", catalog="tpch", schema="tiny")
    con.cursor().execute("SELECT 1").fetchall()

    def run(text):
        cur = con.cursor()
        cur.execute(text)
        rows = cur.fetchall()
        return [d[0] for d in cur.description], [list(r) for r in rows]
    return run


def _mysql():
    import pymysql
    u = urllib.parse.urlparse(os.environ["CHARTLANE_TEST_MYSQL_URL"])
    con = pymysql.connect(host=u.hostname, port=u.port or 3306, user=u.username, password=u.password or "",
                          database=(u.path or "/").lstrip("/") or None, connect_timeout=2)

    def run(text):
        cur = con.cursor()
        cur.execute(text)
        return [d[0] for d in cur.description], [list(r) for r in cur.fetchall()]
    return run


def _exasol():
    import pyexasol
    u = urllib.parse.urlparse(os.environ["CHARTLANE_TEST_EXASOL_URL"])
    con = pyexasol.connect(dsn="%s:%s" % (u.hostname, u.port or 8563), user=u.username, password=u.password or "",
                           encryption=False, connection_timeout=2)

    def run(text):
        stmt = con.execute(text)
        return list(stmt.columns().keys()), [list(r) for r in stmt.fetchall()]
    return run


def _duckdb():
    """Always available: proves the harness (custom SQL, runner, comparison) against DuckDB itself."""
    con = duckdb.connect()

    def run(text):
        cur = con.execute(text)
        return [d[0] for d in cur.description], [list(r) for r in cur.fetchall()]
    return run


CONNECT = {"duckdb": _duckdb, "postgres": _postgres, "trino": _trino, "mysql": _mysql, "exasol": _exasol}


def _oracle():
    con = duckdb.connect()
    con.execute('CREATE TABLE sales("Order ID" BIGINT, Region VARCHAR, Category VARCHAR, Sales DOUBLE, Profit DOUBLE, '
                'Quantity BIGINT, "Order Date" DATE)')
    con.executemany("INSERT INTO sales VALUES (?,?,?,?,?,?,CAST(? AS DATE))", ROWS)
    return DuckDBEngine(con, '"sales"')


def _norm(value):
    if hasattr(value, "isoformat"):
        return value.isoformat()[:10]
    if isinstance(value, float) or hasattr(value, "as_tuple"):
        return round(float(value), 6)
    return value


def _rows(result, ordered):
    rows = [[_norm(v) for v in row] for row in result["rows"]]
    return rows if ordered else sorted(rows, key=lambda r: [(v is None, str(v)) for v in r])


ORDERED = {"sort_desc_by_measure", "top_n_filter"}      # unique sort keys (two_dims_asc has ties: compared as a set)


@pytest.mark.parametrize("dialect", sorted(CONNECT))
@pytest.mark.parametrize("name", sorted(shapes()))
def test_sheet_shape_matches_duckdb_on(dialect, name):
    try:
        run = CONNECT[dialect]()
    except Exception as exc:
        pytest.skip("%s is not reachable: %s" % (dialect, str(exc)[:80]))
    expected = compile_sheet(wb(), shapes()[name], engine=_oracle())
    engine = RenderingEngine(_Runner(run), dialect, custom_sql=custom_sql(dialect))
    actual = compile_sheet(wb(), shapes()[name], engine=engine)
    assert _rows(actual, name in ORDERED) == _rows(expected, name in ORDERED)
    assert actual["measureNames"] == expected["measureNames"]
