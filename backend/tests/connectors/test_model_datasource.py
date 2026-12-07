# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

import duckdb
import pytest

from tests.server.conftest import api, db  # noqa: F401


@pytest.fixture
def dbfile(tmp_path):
    p = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(p)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1, 10, 5.0), (2, 11, 7.5)) v(id, cid, sales)")
    con.execute("CREATE TABLE customers AS SELECT * FROM (VALUES (10, 'Ann'), (11, 'Bob')) v(id, name)")
    con.close()
    return p


def model():
    return {"tables": [{"id": "t1", "name": "orders", "connection": "c1", "table": "orders"}, {"id": "t2", "name": "customers", "connection": "c1", "table": "customers"}],
            "logical": [{"id": "l1", "name": "orders", "physical": {"root": "t1", "joins": [], "unions": []}}, {"id": "l2", "name": "customers", "physical": {"root": "t2", "joins": [], "unions": []}}],
            "relationships": [{"from": "l1", "to": "l2", "on": [{"left": "cid", "op": "=", "right": "id"}]}]}


def test_create_with_a_model_stores_it_and_each_connection(api, dbfile):
    body = {"name": "M", "connection": {"kind": "duckdb", "database": dbfile}, "model": model(), "connections": {"c1": {"kind": "duckdb", "database": dbfile}}}
    r = api.as_("carol").post("/api/connect/datasources", json=body)
    assert r.status_code == 201, r.text
    ds = r.json()["datasource"]
    assert ds["model"]["relationships"][0]["to"] == "l2" and "table" not in ds and "custom_sql" not in ds
    assert ds["connections"]["c1"]["kind"] == "duckdb" and "secret_ref" in ds["connections"]["c1"] and "password" not in json.dumps(ds)


def test_invalid_model_is_422(api, dbfile):
    bad = model()
    bad["relationships"][0]["to"] = "nope"
    r = api.as_("carol").post("/api/connect/datasources", json={"name": "M", "connection": {"kind": "duckdb", "database": dbfile}, "model": bad})
    assert r.status_code == 422
    assert api.as_("carol").post("/api/connect/datasources", json={"name": "M", "connection": {"kind": "duckdb", "database": dbfile}}).status_code == 400   # no model, no table: still invalid
