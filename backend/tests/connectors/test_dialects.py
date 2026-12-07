# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import re

import duckdb
import pytest
import sqlglot

from chartlane.compiler.dialects import DIALECTS, get_dialect, render

OTHERS = ["exasol", "trino", "mysql", "postgres"]


def r(sql, d, **kw):
    return render(sql, d, **kw)


def test_dialect_names():
    assert set(DIALECTS) == {"duckdb", "exasol", "trino", "mysql", "postgres"}
    assert get_dialect("Postgres") == "postgres"
    assert get_dialect("postgresql") == "postgres"
    with pytest.raises(ValueError):
        get_dialect("oracle")


def test_duckdb_roundtrip_executes():
    con = duckdb.connect()
    con.execute("CREATE TABLE t AS SELECT * FROM (VALUES (7, 2), (-7, 2)) v(a, b)")
    sql = r("SELECT a // b AS q, a / b AS h FROM t ORDER BY a", "duckdb")
    rows = con.execute(sql).fetchall()
    assert rows[1] == (3, 3.5)
    assert rows[0][1] == -3.5


@pytest.mark.parametrize("d,marker", [("exasol", "DIV(a, b)"), ("mysql", "a DIV b")])
def test_integer_division_exact(d, marker):
    out = r("SELECT a // b AS q FROM t", d)
    assert marker in out
    assert "//" not in out


@pytest.mark.parametrize("d", ["trino", "postgres"])
def test_integer_division_other(d):
    out = r("SELECT a // b AS q FROM t", d)
    assert "//" not in out
    assert re.search(r"TRUNC|DIV|CAST", out)


@pytest.mark.parametrize("d", ["duckdb", "exasol", "trino", "postgres"])
def test_null_ordering_smallest(d):
    out = r("SELECT a FROM t ORDER BY a ASC, b DESC", d)
    assert "a ASC NULLS FIRST" in out
    assert "b DESC NULLS LAST" in out


def test_null_ordering_mysql_native_and_largest_emulated():
    out = r("SELECT a FROM t ORDER BY a ASC, b DESC", "mysql")
    assert "NULLS" not in out and "IS NULL" not in out
    out = r("SELECT a FROM t ORDER BY a ASC", "mysql", nulls="largest")
    assert "a IS NULL" in out
    out = r("SELECT a FROM t ORDER BY a ASC", "postgres", nulls="largest")
    assert "a ASC NULLS LAST" in out
    out = r("SELECT a FROM t ORDER BY a ASC", "postgres", nulls=None)  # DuckDB's own order is kept
    assert "CASE" not in out and "NULLS FIRST" not in out


@pytest.mark.parametrize("d", ["duckdb", "exasol", "mysql", "postgres"])
def test_limit_offset(d):
    out = r("SELECT a FROM t ORDER BY a", d, limit=10, offset=5)
    assert out.endswith("LIMIT 10 OFFSET 5")
    assert r("SELECT a FROM t", d, limit=3).endswith("LIMIT 3")


def test_limit_offset_trino_and_cte():
    out = r("SELECT a FROM t ORDER BY a", "trino", limit=10, offset=5)
    assert out.endswith("OFFSET 5 LIMIT 10")
    out = r("WITH x AS (SELECT a FROM t LIMIT 99) SELECT a FROM x", "postgres", limit=4)
    assert out.endswith("LIMIT 4") and "LIMIT 99" in out


def test_limit_replaces_outer_limit():
    out = r("SELECT a FROM t LIMIT 100", "mysql", limit=5)
    assert "LIMIT 5" in out and "100" not in out


def test_quoting():
    sql = 'SELECT "Order Date", Region FROM "My Table"'
    assert "`Order Date`" in r(sql, "mysql") and "`My Table`" in r(sql, "mysql")
    for d in ["exasol", "trino", "postgres", "duckdb"]:
        out = r(sql, d)
        assert '"Order Date"' in out and '"My Table"' in out
        assert " Region" in out and '"Region"' not in out
    assert '"select"' in r('SELECT "select" FROM t', "exasol")


def test_date_trunc_mysql_no_epoch_hack():
    out = r("SELECT DATE_TRUNC('month', d) AS m FROM t", "mysql")
    assert "0000-01-01" not in out
    for d in ["exasol", "trino", "postgres"]:
        assert "DATE_TRUNC('MONTH', d)" in r("SELECT DATE_TRUNC('month', d) AS m FROM t", d)


def test_date_add_days():
    sql = "SELECT d + INTERVAL 3 DAY AS e FROM t"
    assert "INTERVAL" in r(sql, "postgres")
    assert "ADD_DAYS(d, 3)" in r(sql, "exasol")
    assert "INTERVAL 3 DAY" in r(sql, "mysql")
    assert "DATE_ADD('DAY', 3, d)" in r(sql, "trino")


def test_date_diff_month_counts_boundaries():
    sql = "SELECT DATE_DIFF('month', a, b) AS m FROM t"
    for d in ["exasol", "mysql"]:
        out = r(sql, d)
        assert "MONTHS_BETWEEN" not in out and "DATEDIFF" not in out and "* 12" in out
    assert "DATE_DIFF('month', DATE_TRUNC('month', a), DATE_TRUNC('month', b))" in r(sql, "trino")
    assert "DATE_DIFF('DAY'" in r("SELECT DATE_DIFF('day', a, b) FROM t", "duckdb")


def test_day_diff():
    sql = "SELECT DATE_DIFF('day', a, b) AS m FROM t"
    assert "DAYS_BETWEEN(b, a)" in r(sql, "exasol")
    assert "DATEDIFF(b, a)" in r(sql, "mysql")
    assert "DATE_DIFF('DAY'" in r(sql, "trino")


def test_string_functions():
    sql = "SELECT UPPER(s), LOWER(s), LENGTH(s), SUBSTRING(s, 2, 3), STRPOS(s, 'a'), REPLACE(s, 'a', 'b'), TRIM(s), s || 'x' FROM t"
    my = r(sql, "mysql")
    assert "CONCAT(s, 'x')" in my and "LOCATE('a', s)" in my and "CHAR_LENGTH(s)" in my
    ex = r(sql, "exasol")
    assert "INSTR(s, 'a')" in ex and "SUBSTRING(s, 2, 3)" in ex
    tr = r(sql, "trino")
    assert "STRPOS(s, 'a')" in tr
    pg = r(sql, "postgres")
    assert "POSITION('a' IN s)" in pg


def test_try_cast_and_regex():
    for d in ["exasol", "trino", "duckdb"]:
        assert "TRY_CAST(s AS DOUBLE)" in r("SELECT TRY_CAST(s AS DOUBLE) FROM t", d)
    pg = r("SELECT TRY_CAST(s AS DOUBLE) FROM t", "postgres")
    assert "TRY_CAST" not in pg
    my = r("SELECT REGEXP_MATCHES(s, 'a') FROM t", "mysql")
    assert "REGEXP_LIKE(s, 'a', 'c')" in my      # case-sensitive, as in DuckDB and Tableau (MySQL's default follows the collation)
    assert "REGEXP_LIKE(s, 'a')" in r("SELECT REGEXP_MATCHES(s, 'a') FROM t", "trino")


def test_accepts_expression_and_pretty():
    tree = sqlglot.parse_one("SELECT a FROM t", read="duckdb")
    assert r(tree, "trino") == "SELECT a FROM t"
    assert "\n" in render("SELECT a, b FROM t WHERE a > 1", "postgres", pretty=True)


@pytest.mark.parametrize("d", OTHERS + ["duckdb"])
def test_cte_pipeline_and_filters_render(d):
    sql = ("WITH base AS (SELECT * FROM t), ctxf AS (SELECT * FROM base WHERE a > 1) "
           "SELECT region, SUM(sales) AS s FROM ctxf GROUP BY region HAVING SUM(sales) > 10 ORDER BY s DESC")
    out = r(sql, d)
    assert out.startswith("WITH base AS") and "GROUP BY region" in out and "HAVING" in out
