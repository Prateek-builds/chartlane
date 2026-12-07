# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Helpers for function tests: run one function on literal values inside DuckDB."""
from typing import Any, List

import duckdb
from sqlglot import exp

from chartlane.compiler import registry
from chartlane.compiler.funcdef import Ctx, WindowSpec, lit


def run_sql(sql: str, con=None):
    """Run `SELECT <sql>` and return the first value."""
    con = con or duckdb.connect()
    return con.execute("SELECT " + sql).fetchone()[0]


def _args(values):
    return [v if isinstance(v, exp.Expression) else lit(v) for v in values]


def run_func(name: str, *args: Any):
    """Build scalar function `name` over python literals, run it in DuckDB, return the value."""
    fd = registry.get(name)
    assert fd is not None, "function %s not registered" % name
    return run_sql(fd.build(_args(args), Ctx()).sql(dialect="duckdb"))


def run_agg(name: str, values: List[Any], *extra: Any):
    """Aggregate function over a one-column table x built from `values` (None allowed)."""
    fd = registry.get(name)
    assert fd is not None, "function %s not registered" % name
    con = duckdb.connect()
    con.execute("CREATE TABLE t(x DOUBLE)")
    for v in values:
        con.execute("INSERT INTO t VALUES (?)", [v])
    sql = fd.build([exp.column("x")] + _args(extra), Ctx()).sql(dialect="duckdb")
    return con.execute("SELECT %s FROM t" % sql).fetchone()[0]


def run_window(name: str, values: List[Any], *extra: Any, partitions=None):
    """Table-calc function over rows (i, p, x) ordered by i; partitions = optional list of partition keys.
    Returns the list of results in order of i."""
    fd = registry.get(name)
    assert fd is not None, "function %s not registered" % name
    con = duckdb.connect()
    con.execute("CREATE TABLE res(i INTEGER, p VARCHAR, x DOUBLE)")
    for i, v in enumerate(values):
        con.execute("INSERT INTO res VALUES (?,?,?)", [i, partitions[i] if partitions else "a", v])
    win = WindowSpec([exp.column("p")] if partitions else [], [(exp.column("i"), False)])
    sql = fd.build([exp.column("x")] + _args(extra), Ctx(window=win)).sql(dialect="duckdb")
    return [r[0] for r in con.execute("SELECT %s FROM res ORDER BY i" % sql).fetchall()]
