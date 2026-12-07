# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Cross-connection joins and relationships through DuckDB federation: tables of other connections are loaded into an in-memory DuckDB."""
import duckdb
import pytest

from chartlane.data.run import close_pools, run_sheet


def pill(field, agg="NONE", discrete=True):
    return {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}


@pytest.fixture
def ds(tmp_path):
    a, b = str(tmp_path / "a.duckdb"), str(tmp_path / "b.duckdb")
    c = duckdb.connect(a)
    c.execute("CREATE TABLE customers(id INTEGER, name VARCHAR, region VARCHAR)")
    c.execute("INSERT INTO customers VALUES (1,'Ann','East'),(2,'Bob','West'),(3,'Cy','East')")
    c.close()
    c = duckdb.connect(b)
    c.execute("CREATE TABLE orders(oid INTEGER, cust_id INTEGER, amount DOUBLE)")
    c.execute("INSERT INTO orders VALUES (10,1,100),(11,1,50),(12,2,70),(13,9,5)")
    c.close()
    yield {"id": "f", "kind": "duckdb", "connection": {"database": a}, "logical": "L", "model": {
        "tables": [{"id": "c", "name": "customers", "table": "customers"},
                   {"id": "o", "name": "orders", "table": "orders", "kind": "duckdb", "connection": {"database": b}}],
        "logical": [{"id": "L", "physical": {"root": "c", "joins": [{"left": "c", "right": "o", "type": "left",
                                                                     "on": [{"left": "id", "op": "=", "right": "cust_id"}]}]}},
                    {"id": "Cust", "physical": {"root": "c"}}, {"id": "Ord", "physical": {"root": "o"}}],
        "relationships": []}}
    close_pools()


WB = {"datasources": [{"id": "f", "name": "F"}], "calcs": [], "parameters": []}


def sheet(columns, rows, ds_id="f"):
    return {"datasource": ds_id, "columns": columns, "rows": rows, "marks": {"type": "bar"}, "filters": [], "measureValues": [], "sort": []}


def test_physical_join_across_two_connections(ds):
    res = run_sheet(WB, sheet([pill("region")], [pill("amount", "SUM", False)]), ds)
    assert {r[0]: r[1] for r in res["rows"]} == {"East": 150.0, "West": 70.0}


def test_relationship_across_two_connections(ds):
    ds["model"]["logical"] = [l for l in ds["model"]["logical"] if l["id"] != "L"]     # relationships relate the separate logical tables
    ds["model"]["relationships"] = [{"from": "Cust", "to": "Ord", "on": [{"left": "id", "op": "=", "right": "cust_id"}]}]
    ds["logical"] = "Cust"
    res = run_sheet(WB, sheet([pill("region")], [pill("amount", "SUM", False)]), ds)
    got = {r[0]: r[1] for r in res["rows"]}
    assert got["East"] == 150.0 and got["West"] == 70.0 and got[None] == 5.0     # the order without a customer is a NULL member


def test_a_model_on_one_connection_is_not_federated(ds):
    from chartlane.data.federation import is_federated
    assert is_federated(ds) is True
    local = {k: v for k, v in ds.items() if k != "model"}
    local["model"] = {"tables": [{"id": "c", "name": "customers", "table": "customers"}], "logical": [{"id": "L", "physical": {"root": "c"}}]}
    assert is_federated(local) is False
