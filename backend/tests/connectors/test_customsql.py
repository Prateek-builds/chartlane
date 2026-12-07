# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import datetime as dt

import duckdb
import pytest

from chartlane.connectors.customsql import (ParameterError, custom_sql_relation, fill_initial_sql, join_subquery, rawsql,
                                        split_statements, substitute_parameters)
from chartlane.identity import ViewerContext


def test_substitute_types():
    sql = "SELECT * FROM t WHERE a = <Parameters.N> AND b = <Parameters.S> AND d >= <Parameters.D> AND f = <Parameters.F> AND z = <Parameters.Z>"
    out = substitute_parameters(sql, {"N": 5, "S": "x", "D": dt.date(2024, 1, 2), "F": True, "Z": None}, "duckdb")
    assert "a = 5" in out and "b = 'x'" in out and "DATE '2024-01-02'" in out
    assert "f = TRUE" in out and "z = NULL" in out


def test_substitute_datetime_float_and_names_with_spaces():
    out = substitute_parameters("x = <Parameters.Start Date> AND y = <Parameters.R>",
                                {"Start Date": dt.datetime(2024, 1, 2, 3, 4, 5), "R": 1.5}, "trino")
    assert "TIMESTAMP '2024-01-02 03:04:05'" in out and "y = 1.5" in out


def test_quote_injection_safe():
    evil = "x'; DROP TABLE t; --"
    out = substitute_parameters("SELECT <Parameters.S>", {"S": evil}, "postgres")
    assert out == "SELECT 'x''; DROP TABLE t; --'"
    con = duckdb.connect()
    assert con.execute(substitute_parameters("SELECT <Parameters.S>", {"S": evil}, "duckdb")).fetchone()[0] == evil


def test_mysql_backslash_escaped():
    out = substitute_parameters("SELECT <Parameters.S>", {"S": "a\\' OR 1=1 -- "}, "mysql")
    assert out == "SELECT 'a\\\\'' OR 1=1 -- '"


def test_unknown_and_bad_values():
    with pytest.raises(ParameterError):
        substitute_parameters("SELECT <Parameters.Nope>", {}, "duckdb")
    with pytest.raises(ParameterError):
        substitute_parameters("SELECT <Parameters.X>", {"X": float("nan")}, "duckdb")
    with pytest.raises(ParameterError):
        substitute_parameters("SELECT <Parameters.X>", {"X": object()}, "duckdb")


def test_no_markers_unchanged_and_repeats():
    assert substitute_parameters("SELECT 1", {}, "duckdb") == "SELECT 1"
    assert substitute_parameters("<Parameters.A>+<Parameters.A>", {"A": 2}, "duckdb") == "2+2"


def test_custom_sql_relation_wraps_subquery():
    out = custom_sql_relation("SELECT a FROM t WHERE a > <Parameters.N>;  \n", {"N": 3}, "duckdb")
    assert out == "(SELECT a FROM t WHERE a > 3) AS t"
    assert custom_sql_relation("SELECT 1 AS a", {}, "mysql", alias="q") == "(SELECT 1 AS a) AS q"
    con = duckdb.connect()
    assert con.execute("SELECT a FROM " + custom_sql_relation("SELECT 7 AS a", {}, "duckdb")).fetchone() == (7,)


def test_custom_sql_comment_trailing_semicolon():
    out = custom_sql_relation("SELECT 1 AS a -- note\n;", {}, "postgres")
    assert out.endswith(") AS t") and ";" not in out


def test_fill_initial_sql():
    v = ViewerContext(username="ann.lee", full_name="Ann Lee")
    sql = "EXECUTE SCRIPT sec.REGISTER_SESSION('[TableauServerUser]', '[TableauServerUserFull]')"
    assert fill_initial_sql(sql, v) == "EXECUTE SCRIPT sec.REGISTER_SESSION('ann.lee', 'Ann Lee')"


def test_fill_initial_sql_escapes_quotes_and_rejects_anonymous():
    v = ViewerContext(username="o'brien", full_name="O'Brien")
    assert fill_initial_sql("SELECT '[TableauServerUser]'", v) == "SELECT 'o''brien'"
    with pytest.raises(ParameterError):
        fill_initial_sql("SELECT '[TableauServerUser]'", ViewerContext(username=""))
    assert fill_initial_sql("SET x = 1", ViewerContext(username="")) == "SET x = 1"


def test_split_statements_respects_quotes():
    assert split_statements("SELECT 1; SELECT ';' ; ") == ["SELECT 1", "SELECT ';'"]
    assert split_statements("") == []


def test_rawsql():
    assert rawsql("REGEXP_REPLACE(%1, 'a', %2)", ["s", "'z'"], "exasol") == "REGEXP_REPLACE((s), 'a', ('z'))"
    assert rawsql("NOW()", [], "mysql") == "NOW()"
    with pytest.raises(ValueError):
        rawsql("F(%3)", ["a"], "mysql")


def test_join_subquery_executes_and_quotes():
    spec_base = {"table": "orders", "alias": "o"}
    joins = [{"type": "left", "table": "customers", "alias": "c",
              "on": [{"left": ["o", "cust"], "op": "=", "right": ["c", "id"]}]}]
    select = [["o", "id", "Order ID"], ["c", "name", "Customer Name"]]
    out = join_subquery(spec_base, joins, select, "duckdb")
    con = duckdb.connect()
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1, 10), (2, 99)) v(id, cust)")
    con.execute("CREATE TABLE customers AS SELECT * FROM (VALUES (10, 'Ann')) v(id, name)")
    rows = con.execute("SELECT * FROM " + out + " ORDER BY 1").fetchall()
    assert rows == [(1, "Ann"), (2, None)]
    assert '"Customer Name"' in out and "LEFT JOIN" in out
    assert "`Customer Name`" in join_subquery(spec_base, joins, select, "mysql")


def test_join_types_and_multi_condition_and_sql_table():
    base = {"table": "main.a", "alias": "a"}
    joins = [{"type": "inner", "table": {"sql": "SELECT 1 AS k, 2 AS l"}, "alias": "b",
              "on": [{"left": ["a", "k"], "op": "=", "right": ["b", "k"]},
                     {"left": ["a", "l"], "op": ">=", "right": ["b", "l"]}]}]
    out = join_subquery(base, joins, [["a", "k", "k"]], "trino")
    assert "INNER JOIN (SELECT 1 AS k, 2 AS l)" in out and " AND " in out and ">=" in out
    assert '"main"."a"' in out
    full = join_subquery(base, [dict(joins[0], type="full")], [["a", "k", "k"]], "postgres")
    assert "FULL JOIN" in full
    with pytest.raises(ValueError):
        join_subquery(base, [dict(joins[0], type="cross")], [["a", "k", "k"]], "postgres")
