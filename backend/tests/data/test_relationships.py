# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Relationships (Tableau's logical layer): join only the used tables, aggregate each measure table at the view's level (no duplicated measures),
keep unmatched members. Oracle: hand-written per-table aggregates, then a full outer join of the answers."""
import duckdb
import pytest

from chartlane.data.run import close_pools, run_sheet


def pill(field, agg="NONE", discrete=True):
    return {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}


@pytest.fixture
def ds(tmp_path):
    path = str(tmp_path / "r.duckdb")
    c = duckdb.connect(path)
    c.execute("CREATE TABLE customers(id INTEGER, name VARCHAR, region VARCHAR)")
    c.execute("INSERT INTO customers VALUES (1,'Ann','East'),(2,'Bob','West'),(3,'Cy','East'),(4,'Di','North')")
    c.execute("CREATE TABLE orders(oid INTEGER, cust_id INTEGER, amount DOUBLE)")
    c.execute("INSERT INTO orders VALUES (10,1,100),(11,1,50),(12,2,70),(13,9,5)")           # order 13 belongs to no customer
    c.execute("CREATE TABLE returns(rid INTEGER, order_id INTEGER, refund DOUBLE)")
    c.execute("INSERT INTO returns VALUES (1,10,10),(2,10,5),(3,12,7)")                       # order 10 has TWO returns: a plain join would double its amount
    c.close()
    yield {"id": "r", "kind": "duckdb", "connection": {"database": path}, "model": {
        "tables": [{"id": "c", "name": "customers", "table": "customers"}, {"id": "o", "name": "orders", "table": "orders"},
                   {"id": "r", "name": "returns", "table": "returns"}],
        "logical": [{"id": "Customers", "physical": {"root": "c"}}, {"id": "Orders", "physical": {"root": "o"}},
                    {"id": "Returns", "physical": {"root": "r"}}],
        "relationships": [
            {"from": "Customers", "to": "Orders", "on": [{"left": "id", "op": "=", "right": "cust_id"}],
             "cardinality": {"from": "one", "to": "many"}, "integrity": {"from": "some", "to": "some"}},
            {"from": "Orders", "to": "Returns", "on": [{"left": "oid", "op": "=", "right": "order_id"}]}]}}
    close_pools()


WB = {"datasources": [{"id": "r", "name": "R"}], "calcs": [], "parameters": []}


def sheet(columns, rows, filters=None):
    return {"datasource": "r", "columns": columns, "rows": rows, "marks": {"type": "bar"}, "filters": filters or [],
            "measureValues": [], "sort": []}


def table(res, dims=1):
    return {tuple(r[:dims]): r[dims:] for r in res["rows"]}


def test_measures_from_two_tables_are_not_duplicated(ds):
    res = run_sheet(WB, sheet([pill("region")], [pill("amount", "SUM", False), pill("refund", "SUM", False)]), ds)
    got = table(res)
    # per-table aggregates: orders by region East 150 / West 70; returns by region East 15 (orders 10) / West 7; North has neither
    assert got[("East",)] == [150.0, 15.0] and got[("West",)] == [70.0, 7.0]
    assert got[("North",)] == [None, None]                     # customer Di has no orders: kept, like Tableau's outer behaviour
    assert got[(None,)] == [5.0, None]                         # order 13 has no customer: a Null region member, not dropped, not duplicated
    assert [c["field"] for c in res["columns"]] == ["region", "amount", "refund"]


def test_unmatched_orders_are_kept_for_an_orders_only_view(ds):
    res = run_sheet(WB, sheet([pill("oid")], [pill("amount", "SUM", False)]), ds)
    assert table(res) == {(10,): [100.0], (11,): [50.0], (12,): [70.0], (13,): [5.0]}
    assert sum(r[1] for r in res["rows"]) == 225.0              # order 13 (no customer) is still counted: only used tables are joined


def test_a_dimension_from_another_table_and_a_measure_use_the_relationship(ds):
    res = run_sheet(WB, sheet([pill("name")], [pill("amount", "SUM", False)]), ds)
    got = table(res)
    assert got[("Ann",)] == [150.0] and got[("Bob",)] == [70.0] and got[("Cy",)] == [None] and got[(None,)] == [5.0]
    assert sum(r[1] or 0 for r in res["rows"]) == 225.0


def test_filter_on_another_table_and_a_single_table_view(ds):
    flt = {"kind": "categorical", "field": pill("region"), "values": ["East"], "exclude": False}
    res = run_sheet(WB, sheet([pill("oid")], [pill("amount", "SUM", False)], [flt]), ds)
    assert table(res) == {(10,): [100.0], (11,): [50.0]}
    only = run_sheet(WB, sheet([pill("region")], []), ds)
    assert {r[0] for r in only["rows"]} == {"East", "West", "North"}


def test_fields_carry_their_logical_table_as_source(ds):
    from chartlane.data.relationships import field_sources
    from chartlane.data.run import _PoolRunner, get_pools
    sources = field_sources(ds, _PoolRunner(get_pools(ds), None), "duckdb")
    assert sources["region"] == "Customers" and sources["amount"] == "Orders" and sources["refund"] == "Returns"
