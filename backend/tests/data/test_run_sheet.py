# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""run_sheet: the single engine entry point (connector kinds, rendering, custom SQL, viewer identity)."""
import duckdb
import pytest

from chartlane.connectors.base import ConnectionSpec, QueryResult
from chartlane.connectors.fake import FakeConnector
from chartlane.connectors.pools import IdentityRequired, ViewerPools
from chartlane.data import run
from chartlane.identity import ViewerContext

from tests.compiler.test_sheet import DS, calc, measure, pill, sheet, workbook
from tests.conftest import SALES

PAT = ViewerContext(username="pat", full_name="Pat", groups=frozenset())


@pytest.fixture
def duck_file(tmp_path):
    path = str(tmp_path / "sales.duckdb")
    con = duckdb.connect(path)
    con.execute('CREATE TABLE sales("Order ID" INTEGER, Region VARCHAR, Category VARCHAR, Segment VARCHAR, "Order Date" DATE, '
                'Sales DOUBLE, Profit DOUBLE, Quantity INTEGER, Customer VARCHAR)')
    con.executemany("INSERT INTO sales VALUES (?,?,?,?,?,?,?,?,?)", SALES)
    con.close()
    return path


def _by_region(result):
    names = [c["field"] for c in result["columns"]]
    return {row[names.index("Region")]: row[names.index("Sales")] for row in result["rows"]}


def test_duckdb_connector_table(duck_file):
    ds = {"id": "d", "kind": "duckdb", "connection": {"database": duck_file}, "table": "sales"}
    spec = sheet(columns=[pill("Region")], rows=[measure("Sales")])
    result = run.run_sheet(workbook(), spec, ds, viewer=PAT)
    assert _by_region(result)["East"] == 600.0
    run.close_pools()


def test_custom_sql_with_parameter(duck_file):
    ds = {"id": "d2", "kind": "duckdb", "connection": {"database": duck_file},
          "custom_sql": "SELECT * FROM sales WHERE Sales >= <Parameters.Min Sales>"}
    wb = workbook(parameters=[{"name": "Min Sales", "type": "real", "value": 250.0}])
    result = run.run_sheet(wb, sheet(columns=[pill("Region")], rows=[measure("Sales")]), ds)
    assert _by_region(result) == {"East": 300.0, "West": 400.0, "South": 500.0, "North": 250.0}
    run.close_pools()


def test_viewer_reaches_user_functions(duck_file):
    ds = {"id": "d3", "kind": "duckdb", "connection": {"database": duck_file}, "table": "sales"}
    wb = workbook(calcs=[calc("Who", "USERNAME()")])
    result = run.run_sheet(wb, sheet(columns=[pill("Who", discrete=True)], rows=[measure("Sales")]), ds, viewer=PAT)
    assert result["rows"][0][0] == "pat"
    run.close_pools()


def test_identity_required_for_impersonated_source():
    spec = ConnectionSpec(kind="fake", identity="impersonate")
    pools = ViewerPools(spec, lambda s, v: FakeConnector(viewer=v))
    ds = {"id": "x", "kind": "fake", "table": "t"}
    with pytest.raises(IdentityRequired):
        run.run_sheet(workbook(), sheet(columns=[pill("Region")], rows=[measure("Sales")]), ds, viewer=None, pools=pools)


class _Recorder:
    def __init__(self):
        self.sql = []

    def execute(self, sql):
        self.sql.append(sql)
        return QueryResult(columns=["a"], types=["INTEGER"], rows=[[1]])


def test_sql_is_rendered_for_the_target_dialect():
    rec = _Recorder()
    engine = run.RenderingEngine(rec, "trino", table="s.t")
    engine.execute('SELECT MEDIAN("x") FROM "s"."t"')
    assert "APPROX" not in rec.sql[-1].upper() and "ARRAY_SORT" in rec.sql[-1].upper()
    assert engine.columns() == [("a", "BIGINT")]
    assert "1 = 0" in rec.sql[-1]


def test_custom_sql_is_bound_as_a_cte():
    rec = _Recorder()
    engine = run.RenderingEngine(rec, "postgres", custom_sql="SELECT 1 AS a")
    engine.execute("SELECT a FROM %s" % engine.relation)
    assert rec.sql[-1].startswith("WITH chartlane_custom_sql AS (SELECT 1 AS a) SELECT")
    engine.execute("WITH q AS (SELECT 1) SELECT * FROM q")
    assert rec.sql[-1].startswith("WITH chartlane_custom_sql AS (SELECT 1 AS a), q AS")


def test_unknown_kind_is_an_error():
    with pytest.raises(ValueError):
        run.run_sheet(workbook(), sheet(columns=[pill("Region")], rows=[measure("Sales")]), {"id": "z", "kind": "oracle"})
