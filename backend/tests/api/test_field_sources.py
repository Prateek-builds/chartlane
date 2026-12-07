# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Fields carry `source`, the logical table that provides them (relationships / logical layer); oracle tests."""
import duckdb
import pytest

from chartlane.data.run import build_engine, close_pools

WB = {"chartlane": "0.1", "name": "w", "datasources": [{"id": "r", "name": "R"}], "calcs": [], "parameters": [], "sheets": {}, "dashboards": {}, "order": []}


@pytest.fixture
def client():
    from fastapi.testclient import TestClient
    from chartlane.app import app
    return TestClient(app)


@pytest.fixture
def ds(tmp_path):
    path = str(tmp_path / "r.duckdb")
    c = duckdb.connect(path)
    c.execute("CREATE TABLE customers(id INTEGER, name VARCHAR, region VARCHAR)")
    c.execute("INSERT INTO customers VALUES (1,'Ann','East')")
    c.execute("CREATE TABLE orders(oid INTEGER, cust_id INTEGER, amount DOUBLE)")
    c.execute("INSERT INTO orders VALUES (10,1,100)")
    c.close()
    yield {"id": "r", "kind": "duckdb", "connection": {"database": path}, "model": {
        "tables": [{"id": "c", "name": "customers", "table": "customers"}, {"id": "o", "name": "orders", "table": "orders"}],
        "logical": [{"id": "Customers", "physical": {"root": "c"}}, {"id": "Orders", "physical": {"root": "o"}}],
        "relationships": [{"from": "Customers", "to": "Orders", "on": [{"left": "id", "op": "=", "right": "cust_id"}]}]}}
    close_pools()


def test_fields_with_sources_marks_each_field_with_its_logical_table(ds):
    from chartlane.data.field_meta import fields_with_sources
    fields = fields_with_sources(build_engine(WB, ds), ds)
    by = {f["name"]: f for f in fields}
    assert by["region"]["source"] == "Customers" and by["name"]["source"] == "Customers"
    assert by["amount"]["source"] == "Orders" and by["oid"]["source"] == "Orders"
    assert by["id"]["source"] == "Customers"                                  # first logical table that provides it
    assert {"name", "type", "role"} <= set(by["amount"])                       # the usual metadata is kept


def test_no_model_means_no_source_key(tmp_path):
    from chartlane.data.field_meta import fields_with_sources
    path = str(tmp_path / "p.duckdb")
    c = duckdb.connect(path); c.execute("CREATE TABLE t(a INTEGER)"); c.close()
    plain = {"id": "p", "kind": "duckdb", "connection": {"database": path}, "table": "t"}
    fields = fields_with_sources(build_engine(WB, plain), plain)
    assert fields and all("source" not in f for f in fields)
    close_pools()


def test_a_failing_source_lookup_never_breaks_the_field_list(ds, monkeypatch):
    from chartlane.data import field_meta
    def boom(*a, **k):
        raise RuntimeError("catalog unavailable")
    monkeypatch.setattr(field_meta, "field_sources", boom)
    fields = field_meta.fields_with_sources(build_engine(WB, ds), ds)
    assert fields and all("source" not in f for f in fields)


def test_workbook_fields_route_returns_the_sources(client, ds, monkeypatch):
    from chartlane.api import authoring
    monkeypatch.setattr(authoring, "_engine_with_datasource", lambda caller, workbook, dsid, pv: (build_engine(WB, ds), ds))
    r = client.post("/api/workbook-fields", json={"workbook": WB, "datasource": "r"})
    assert r.status_code == 200, r.text
    by = {f["name"]: f for f in r.json()}
    assert by["region"]["source"] == "Customers" and by["amount"]["source"] == "Orders"
