# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""run_sheet on a data source with a physical model: joins/unions are the relation the sheet runs on (DuckDB file)."""
import duckdb
import pytest

from chartlane.data.run import close_pools, run_sheet


def pill(field, agg="NONE", discrete=True):
    return {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}


@pytest.fixture
def ds(tmp_path):
    path = str(tmp_path / "m.duckdb")
    c = duckdb.connect(path)
    c.execute("CREATE TABLE customers(id INTEGER, name VARCHAR, region VARCHAR)")
    c.execute("INSERT INTO customers VALUES (1,'Ann','East'),(2,'Bob','West'),(3,'Cy','East'),(4,'Di',NULL)")
    c.execute("CREATE TABLE orders(oid INTEGER, cust_id INTEGER, amount DOUBLE)")
    c.execute("INSERT INTO orders VALUES (10,1,100),(11,1,50),(12,2,70),(13,9,5)")
    c.close()
    yield {"id": "m", "kind": "duckdb", "connection": {"database": path}, "logical": "L", "model": {
        "tables": [{"id": "c", "name": "customers", "table": "customers"}, {"id": "o", "name": "orders", "table": "orders"}],
        "logical": [{"id": "L", "physical": {"root": "c", "joins": [{"left": "c", "right": "o", "type": "left",
                                                                     "on": [{"left": "id", "op": "=", "right": "cust_id"}]}]}}]}}
    close_pools()


def test_sheet_over_a_joined_logical_table(ds):
    wb = {"datasources": [{"id": "m", "name": "M"}], "calcs": [], "parameters": []}
    sheet = {"datasource": "m", "columns": [pill("region")], "rows": [pill("amount", "SUM", False)], "marks": {"type": "bar"},
             "filters": [], "measureValues": [], "sort": []}
    res = run_sheet(wb, sheet, ds)
    got = {r[0]: r[1] for r in res["rows"]}
    assert got == {"East": 150.0, "West": 70.0, None: None}
