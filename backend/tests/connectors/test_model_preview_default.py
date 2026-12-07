# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The editor's default Model preview of a related model is its first related pair (both tables), not the first table alone."""
import duckdb
import pytest

from tests.server.conftest import api, db  # noqa: F401


@pytest.fixture
def dbfile(tmp_path):
    path = str(tmp_path / "multi.duckdb")
    con = duckdb.connect(path)
    con.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1,'East',10),(2,'West',20)) v(order_id,region,sales)")
    con.execute("CREATE TABLE people AS SELECT * FROM (VALUES ('East','Ann'),('West','Bo')) v(region,manager)")
    con.close()
    return path


def _model():
    return {
        "tables": [{"id": "t1", "name": "orders", "connection": "c1", "table": "orders"}, {"id": "t2", "name": "people", "connection": "c1", "table": "people"}],
        "logical": [
            {"id": "l1", "name": "orders", "physical": {"root": "t1", "joins": [], "unions": []}},
            {"id": "l2", "name": "people", "physical": {"root": "t2", "joins": [], "unions": []}},
        ],
        "relationships": [{"from": "l1", "to": "l2", "on": [{"left": "region", "op": "=", "right": "region"}]}],
    }


def _post(api, dbfile, **extra):
    body = dict({"model": _model(), "connections": {"c1": {"kind": "duckdb", "database": dbfile}}, "limit": 10}, **extra)
    return api.as_("admin").post("/api/connect/model/preview", json=body)


def test_default_preview_includes_the_related_table(api, dbfile):
    r = _post(api, dbfile)
    assert r.status_code == 200, r.text
    names = [c["name"] if isinstance(c, dict) else c for c in r.json()["columns"]]
    assert "manager" in names and "sales" in names


def test_a_chosen_logical_table_still_previews_alone(api, dbfile):
    r = _post(api, dbfile, logicalId="l1")
    assert r.status_code == 200, r.text
    names = [c["name"] if isinstance(c, dict) else c for c in r.json()["columns"]]
    assert "manager" not in names and "sales" in names


def _union_model(add_source=True):
    model = _model()
    model["tables"].append({"id": "t3", "name": "orders_2023", "connection": "c1", "table": "orders_2023"})
    model["logical"] = [{"id": "l1", "name": "orders", "physical": {"root": "t1", "joins": [], "unions": [{"id": "u1", "tables": ["t3"], "addSourceColumn": add_source}]}}]
    model["relationships"] = []
    return model


def test_a_union_added_in_the_physical_layer_stacks_under_the_root_table(api, dbfile):
    con = duckdb.connect(dbfile)
    con.execute("CREATE TABLE orders_2023 AS SELECT * FROM (VALUES (9,'South',90)) v(order_id,region,sales)")
    con.close()
    body = {"model": _union_model(), "connections": {"c1": {"kind": "duckdb", "database": dbfile}}, "limit": 10, "logicalId": "l1"}
    r = api.as_("admin").post("/api/connect/model/preview", json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    names = [c["name"] for c in out["columns"]]
    assert "Table Name" in names
    assert len(out["rows"]) == 3
    assert {row[names.index("Table Name")] for row in out["rows"]} == {"orders", "orders_2023"}


def test_loose_union_with_a_join_keeps_both(api, dbfile):
    con = duckdb.connect(dbfile)
    con.execute("CREATE TABLE orders_2023 AS SELECT * FROM (VALUES (9,'South',90)) v(order_id,region,sales)")
    con.close()
    model = _union_model(add_source=False)
    model["logical"][0]["physical"]["joins"] = [{"left": "t1", "right": "t2", "type": "left", "on": [{"left": "region", "op": "=", "right": "region"}]}]
    body = {"model": model, "connections": {"c1": {"kind": "duckdb", "database": dbfile}}, "limit": 10, "logicalId": "l1"}
    r = api.as_("admin").post("/api/connect/model/preview", json=body)
    assert r.status_code == 200, r.text
    names = [c["name"] for c in r.json()["columns"]]
    assert "manager" in names and len(r.json()["rows"]) == 3


def test_a_pivot_in_the_physical_layer_reaches_the_preview(api, dbfile):
    model = _union_model()
    model["tables"] = model["tables"][:1]
    model["logical"] = [{"id": "l1", "name": "orders", "physical": {"root": "t1", "joins": [], "unions": [], "pivots": [{"id": "p1", "columns": ["order_id", "sales"], "names": "Measure", "values": "Number"}]}}]
    body = {"model": model, "connections": {"c1": {"kind": "duckdb", "database": dbfile}}, "limit": 10, "logicalId": "l1"}
    r = api.as_("admin").post("/api/connect/model/preview", json=body)
    assert r.status_code == 200, r.text
    names = [c["name"] for c in r.json()["columns"]]
    assert names == ["region", "Measure", "Number"] and len(r.json()["rows"]) == 4


def test_pivot_of_mixed_column_types_casts_through_the_preview_path(api, tmp_path):
    path = str(tmp_path / "mixed.duckdb")
    con = duckdb.connect(path)
    con.execute("CREATE TABLE mix AS SELECT * FROM (VALUES ('E', 1, 'a'), ('W', 3, 'b')) v(region, q1, q2)")
    con.close()
    model = {
        "tables": [{"id": "t1", "name": "mix", "connection": "c1", "table": "mix"}],
        "logical": [{"id": "l1", "name": "mix", "physical": {"root": "t1", "joins": [], "unions": [], "pivots": [{"id": "p1", "columns": ["q1", "q2"]}]}}],
        "relationships": [],
    }
    body = {"model": model, "connections": {"c1": {"kind": "duckdb", "database": path}}, "limit": 10, "logicalId": "l1"}
    r = api.as_("admin").post("/api/connect/model/preview", json=body)
    assert r.status_code == 200, r.text
    assert sorted(r.json()["rows"]) == [["E", "q1", "1"], ["E", "q2", "a"], ["W", "q1", "3"], ["W", "q2", "b"]]
