# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test: Tableau's MAKEDATE / MAKETIME / MAKEDATETIME return NULL for impossible inputs,
they never fail the query."""
import datetime as dt

import pytest

from tests.helpers import run_func

D = dt.date


@pytest.mark.parametrize("args,expected", [
    ((2024, 2, 29), D(2024, 2, 29)),
    ((2023, 2, 29), None),      # not a leap year
    ((2024, 2, 30), None),
    ((2024, 13, 1), None),
    ((2024, 0, 10), None),
    ((2024, 4, 31), None),
    ((2024, 1, 0), None),
    ((None, 1, 1), None),
    ((2024, None, 1), None),
    ((2024, 1, None), None),
])
def test_makedate(args, expected):
    assert run_func("MAKEDATE", *args) == expected


def test_makedate_in_a_row_with_one_bad_value_keeps_the_good_rows():
    import duckdb
    from sqlglot import exp
    from chartlane.compiler import registry
    from chartlane.compiler.funcdef import Ctx
    fd = registry.get("MAKEDATE")
    sql = fd.build([exp.column("y"), exp.column("m"), exp.column("d")], Ctx()).sql(dialect="duckdb")
    con = duckdb.connect()
    con.execute("CREATE TABLE t(i INT, y INT, m INT, d INT)")
    con.execute("INSERT INTO t VALUES (1,2024,1,31),(2,2024,2,30),(3,2024,3,1)")
    rows = con.execute("SELECT i, %s FROM t ORDER BY i" % sql).fetchall()
    assert rows == [(1, D(2024, 1, 31)), (2, None), (3, D(2024, 3, 1))]


@pytest.mark.parametrize("args,expected", [
    ((14, 30, 5), dt.time(14, 30, 5)),
    ((None, 0, 0), None),
])
def test_maketime(args, expected):
    # Only the safe cases: Tableau's behaviour for out-of-range times is not documented (not asserted here).
    assert run_func("MAKETIME", *args) == expected
