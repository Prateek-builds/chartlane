# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""D10: a join inside one connection, imported from a Tableau file, becomes SQL that runs.

Always: the imported description holds a JOIN that parses for every dialect and runs on DuckDB.
Live (skipped when unreachable): the same description on Postgres, with tables created and dropped by the test.
"""
import os
import urllib.parse
from pathlib import Path

import duckdb
import pytest
import sqlglot

from chartlane.compiler.dialects import render
from chartlane.compiler.sheet import compile_sheet
from chartlane.data import run
from chartlane.data.run import RenderingEngine
from chartlane.importer.convert import import_bytes
from chartlane.importer.dsmap import to_engine_description

CORPUS = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"


@pytest.fixture(scope="module")
def description():
    r = import_bytes((CORPUS / "postgres_join.twb").read_bytes(), "postgres_join.twb")
    ds = [d for d in r["workbook"]["datasources"] if (d.get("relation") or {}).get("type") == "join"][0]
    return to_engine_description(ds, [], [])


def test_the_join_survives_the_import_as_sql(description):
    sql = description["custom_sql"]
    assert description["kind"] == "postgres" and description["table"] is None
    assert "JOIN" in sql.upper() and "ON" in sql.upper() and "events" in sql and "users" in sql


@pytest.mark.parametrize("dialect", ["duckdb", "postgres", "mysql", "trino", "exasol"])
def test_the_join_renders_for_every_dialect(description, dialect):
    out = render("SELECT name, COUNT(kind) AS n FROM (%s) AS t GROUP BY name" % description["custom_sql"], dialect)
    assert "JOIN" in out.upper()
    assert sqlglot.parse_one(out, read={"mysql": "mysql", "trino": "trino", "postgres": "postgres", "exasol": "oracle", "duckdb": "duckdb"}[dialect])


SHEET = {"datasource": "ds_join", "columns": [{"field": "kind", "agg": "COUNT", "discrete": False, "date": None, "tableCalc": None, "alias": None}],
         "rows": [{"field": "name", "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None}], "marks": {"type": "bar"}, "filters": [], "sort": []}
WB = {"datasources": [{"id": "ds_join", "name": "j"}], "calcs": [], "parameters": []}


def rows_of(res):
    cols = [c["field"] for c in res["columns"]]
    return sorted((r[cols.index("name")], r[1 - cols.index("name")]) for r in res["rows"])


def test_the_join_runs_on_duckdb(description):
    con = duckdb.connect()
    con.execute("CREATE SCHEMA public")
    con.execute("CREATE TABLE public.events AS SELECT * FROM (VALUES (1, 1, 'view'), (2, 1, 'click'), (3, 2, 'view')) v(id, user_id, kind)")
    con.execute("CREATE TABLE public.users AS SELECT * FROM (VALUES (1, 'ann'), (2, 'bob'), (3, 'cy')) v(id, name)")
    from chartlane.data.engine import DuckDBEngine
    from chartlane.connectors.customsql import custom_sql_relation
    eng = DuckDBEngine(con, "(%s) AS t" % description["custom_sql"])
    assert rows_of(compile_sheet(WB, SHEET, engine=eng)) == [("ann", 2), ("bob", 1)]


def test_the_join_runs_on_postgres(description):
    url = os.environ.get("CHARTLANE_TEST_POSTGRES_URL", "postgresql://chartlane:chartlane@localhost:5433/chartlane")
    try:
        import psycopg2
        con = psycopg2.connect(url, connect_timeout=2)
    except Exception as exc:
        pytest.skip("postgres is not reachable: %s" % str(exc)[:80])
    con.autocommit = True
    cur = con.cursor()
    cur.execute("DROP TABLE IF EXISTS public.events; DROP TABLE IF EXISTS public.users")
    cur.execute("CREATE TABLE public.users(id int, name text); INSERT INTO public.users VALUES (1,'ann'),(2,'bob'),(3,'cy')")
    cur.execute("CREATE TABLE public.events(id int, user_id int, kind text); INSERT INTO public.events VALUES (1,1,'view'),(2,1,'click'),(3,2,'view')")
    try:
        from chartlane.connectors.base import QueryResult

        class Runner:
            def execute(self, text):
                if "1 = 0" in text:
                    cur.execute(text)
                    return QueryResult(columns=[d[0] for d in cur.description], types=["string"] * len(cur.description), rows=[])
                cur.execute(text)
                return QueryResult(columns=[d[0] for d in cur.description], types=["string"] * len(cur.description), rows=[list(r) for r in cur.fetchall()])

        eng = RenderingEngine(Runner(), "postgres", custom_sql=description["custom_sql"])
        assert rows_of(compile_sheet(WB, SHEET, engine=eng)) == [("ann", 2), ("bob", 1)]
        # known limit of `SELECT *` over a join (a documented limit): both tables have an `id` column, so a sheet
        # that uses `id` is ambiguous on Postgres; the importer would need the column lists of both tables to disambiguate
        bad = dict(SHEET, rows=[dict(SHEET["rows"][0], field="id")])
        with pytest.raises(Exception):
            compile_sheet(WB, bad, engine=eng)
    finally:
        cur.execute("DROP TABLE IF EXISTS public.events; DROP TABLE IF EXISTS public.users")
        con.close()
