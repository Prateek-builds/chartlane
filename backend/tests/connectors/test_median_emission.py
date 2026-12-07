# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Q2: the SQL the compiler really emits for MEDIAN / QUANTILE_CONT renders to valid, exact SQL per dialect."""
import duckdb
import pytest

from chartlane.compiler.dialects import render
from chartlane.compiler.dialects.parity import UnsupportedForDialect

FORMS = ["SELECT g, MEDIAN(x) AS m FROM t GROUP BY g", "SELECT g, QUANTILE_CONT(x, 0.5 ORDER BY x) AS m FROM t GROUP BY g",
         "SELECT QUANTILE_CONT(x, 0.25) AS q FROM t"]


@pytest.mark.parametrize("sql", FORMS)
@pytest.mark.parametrize("dialect", ["postgres", "exasol", "trino"])
def test_renders_without_duckdb_only_syntax(sql, dialect):
    out = render(sql, dialect).upper()
    assert "QUANTILE_CONT" not in out and "MEDIAN(" not in out
    assert "PERCENTILE_CONT" in out or ("ARRAY_SORT" in out and "ELEMENT_AT" in out)
    assert "ORDER BY X)" not in out.replace("WITHIN GROUP (ORDER BY X)", "")          # no stray `, 0.5 ORDER BY x` argument form


@pytest.mark.parametrize("sql", FORMS)
def test_mysql_is_explicit_never_silently_approximate(sql):
    with pytest.raises(UnsupportedForDialect):
        render(sql, "mysql")


def test_duckdb_values_for_reference():
    con = duckdb.connect()
    con.execute("CREATE TABLE t AS SELECT * FROM (VALUES ('a', 1.0), ('a', 3.0), ('a', 10.0), ('b', 2.0), ('b', 4.0)) v(g, x)")
    assert dict(con.execute(FORMS[0]).fetchall()) == {"a": 3.0, "b": 3.0}
