# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Same expression, same answer: DuckDB is the oracle; Trino / Postgres are compared when reachable.

Golden-string tests (always run) cover Exasol and MySQL, which have no local container.
Env: CHARTLANE_TEST_TRINO_URL (default http://localhost:8080), CHARTLANE_TEST_POSTGRES_URL (postgresql://chartlane:chartlane@localhost:5433/chartlane).
"""
import datetime as dt
import os
import urllib.parse
import urllib.request
from decimal import Decimal

import duckdb
import pytest

from chartlane.compiler.dialects import render

DATES = [dt.date(1899, 12, 31), dt.date(1900, 1, 7), dt.date(2023, 12, 31), dt.date(2024, 2, 29),
         dt.date(2024, 3, 1), dt.date(2024, 5, 15), dt.date(2025, 1, 1)]
VALUES = [(i, d, d2, float(i * 3 % 7), "Abc-%d" % i) for i, (d, d2) in enumerate(zip(DATES, DATES[1:] + DATES[:1]))]

# (name, duckdb-syntax expression); evaluated per row, ordered by id
ROW_CASES = [
    ("year", "DATE_PART('year', d)"), ("month", "DATE_PART('month', d)"), ("day", "DATE_PART('day', d)"),
    ("quarter", "DATE_PART('quarter', d)"), ("dow", "DATE_PART('dow', d)"),
    ("diff_day", "DATE_DIFF('day', d, d2)"), ("diff_month", "DATE_DIFF('month', d, d2)"),
    ("diff_year", "DATE_DIFF('year', d, d2)"),
    ("add_day", "d + INTERVAL 10 DAY"),
    ("trunc_month", "DATE_TRUNC('month', d)"), ("trunc_year", "DATE_TRUNC('year', d)"),
    ("trunc_quarter", "DATE_TRUNC('quarter', d)"),
    ("intdiv", "CAST(x AS INTEGER) // 2"), ("div", "x / 2"),
    ("strpos", "STRPOS(s, '-')"), ("substr", "SUBSTRING(s, 2, 3)"), ("len", "LENGTH(s)"), ("upper", "UPPER(s)"),
    ("concat", "s || '!'"),
    ("regex_extract", "REGEXP_EXTRACT(s, 'A(b)c', 1)"),
]
# aggregate cases over the whole table
AGG_CASES = [("median", "MEDIAN(x)"), ("q25", "QUANTILE_CONT(x, 0.25)"), ("sum", "SUM(x)"), ("avg", "AVG(x)")]

TABLE_SQL = "SELECT id, d, d2, x, s FROM t"


def norm(v):
    if isinstance(v, Decimal):
        v = float(v)
    if isinstance(v, dt.datetime):
        return v.date() if (v.hour, v.minute, v.second) == (0, 0, 0) else v
    if isinstance(v, float):
        return round(v, 6)
    return v


def duck_rows(select):
    con = duckdb.connect()
    con.execute("CREATE TABLE t (id INTEGER, d DATE, d2 DATE, x DOUBLE, s VARCHAR)")
    con.executemany("INSERT INTO t VALUES (?,?,?,?,?)", VALUES)
    return [[norm(v) for v in r] for r in con.execute(select).fetchall()]


def literal_table():
    rows = ", ".join("(%d, DATE '%s', DATE '%s', CAST(%s AS DOUBLE), '%s')" % (i, d, d2, x, s) for i, d, d2, x, s in VALUES)
    return "(SELECT * FROM (VALUES %s) AS v(id, d, d2, x, s)) AS t" % rows


def target_sql(expr, dialect, agg=False):
    # built in DuckDB syntax (inline VALUES table, no DDL needed on the server), then rendered once
    if agg:
        sql = "SELECT %s AS v FROM %s" % (expr, literal_table())
    else:
        sql = "SELECT id, %s AS v FROM %s ORDER BY id" % (expr, literal_table())
    return render(sql, dialect)


def _trino_url():
    return os.environ.get("CHARTLANE_TEST_TRINO_URL", "http://localhost:8080")


def _trino_up():
    try:
        urllib.request.urlopen(_trino_url() + "/v1/info", timeout=2).read()
        return True
    except Exception:
        return False


def run_trino(sql):
    from trino import dbapi
    u = urllib.parse.urlparse(_trino_url())
    cur = dbapi.connect(host=u.hostname, port=u.port or 8080, user="chartlane", catalog="tpch", schema="tiny").cursor()
    cur.execute(sql)
    return [[norm(v) for v in r] for r in cur.fetchall()]


def run_postgres(sql):
    import psycopg2
    con = psycopg2.connect(os.environ.get("CHARTLANE_TEST_POSTGRES_URL", "postgresql://chartlane:chartlane@localhost:5433/chartlane"))
    try:
        cur = con.cursor()
        cur.execute(sql)
        return [[norm(v) for v in r] for r in cur.fetchall()]
    finally:
        con.close()


def _pg_up():
    try:
        import psycopg2
        psycopg2.connect(os.environ.get("CHARTLANE_TEST_POSTGRES_URL", "postgresql://chartlane:chartlane@localhost:5433/chartlane"),
                         connect_timeout=2).close()
        return True
    except Exception:
        return False


RUNNERS = {
    "trino": (run_trino, _trino_up),
    "postgres": (run_postgres, _pg_up),
}


@pytest.mark.parametrize("dialect", ["trino", "postgres"])
@pytest.mark.parametrize("name,expr", ROW_CASES)
def test_row_expressions_match_duckdb(dialect, name, expr):
    run, up = RUNNERS[dialect]
    if not up():
        pytest.skip("%s is not running (docker compose -f docker/trino/docker-compose.yml up -d)" % dialect)
    expected = duck_rows("SELECT id, %s FROM t ORDER BY id" % expr)
    assert run(target_sql(expr, dialect)) == expected


@pytest.mark.parametrize("dialect", ["trino", "postgres"])
@pytest.mark.parametrize("name,expr", AGG_CASES)
def test_aggregates_match_duckdb(dialect, name, expr):
    run, up = RUNNERS[dialect]
    if not up():
        pytest.skip("%s is not running" % dialect)
    expected = duck_rows("SELECT %s FROM t" % expr)
    assert run(target_sql(expr, dialect, agg=True)) == expected


# ---- always-on golden checks (Exasol and MySQL cannot run locally) ----

def test_date_part_golden():
    q = "SELECT DATE_PART('year', d), DATE_PART('dow', d), DATE_PART('quarter', d) FROM t"
    tr = render(q, "trino")
    assert "DATE_PART" not in tr and "EXTRACT(YEAR FROM d)" in tr and "DAY_OF_WEEK(d) % 7" in tr
    ex = render(q, "exasol")
    assert "DATE_PART" not in ex and "EXTRACT(YEAR FROM d)" in ex
    my = render(q, "mysql")
    assert "DATE_PART" not in my and "YEAR(d)" in my and "DAYOFWEEK(d) - 1" in my and "QUARTER(d)" in my
    pg = render(q, "postgres")
    assert "DATE_PART" not in pg and "EXTRACT(DOW FROM d)" in pg


def test_median_golden():
    q = "SELECT MEDIAN(x), QUANTILE_CONT(x, 0.25) FROM t"
    tr = render(q, "trino")
    assert "APPROX_PERCENTILE" not in tr.upper() and "PERCENTILE_CONT" not in tr.upper()
    assert "ARRAY_SORT" in tr.upper() and "ARRAY_AGG" in tr.upper()
    ex = render(q, "exasol")
    assert "PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY x)" in ex
    with pytest.raises(ValueError):  # MySQL has no percentile function: flagged, never silently wrong
        render(q, "mysql")


def test_regex_group_and_flags_golden():
    # Exasol and MySQL cannot return a capture group: flag it (ValueError) rather than return a wrong value
    for d in ("exasol", "mysql"):
        with pytest.raises(ValueError):
            render("SELECT REGEXP_EXTRACT(s, 'a(b)', 1) FROM t", d)
        assert "REGEXP_SUBSTR(s, 'ab')" in render("SELECT REGEXP_EXTRACT(s, 'ab') FROM t", d)
    for d in ("exasol", "mysql"):
        with pytest.raises(ValueError):
            render("SELECT REGEXP_REPLACE(s, 'a', 'b', 'i') FROM t", d)
