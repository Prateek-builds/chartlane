# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import duckdb
import pytest

from chartlane.extracts.options import extract_sql

COLS = [("id", "INTEGER"), ("region", "VARCHAR"), ("cat", "VARCHAR"), ("sales", "DOUBLE"), ("qty", "BIGINT"), ("d", "DATE")]


@pytest.fixture
def con():
    c = duckdb.connect()
    c.execute("CREATE TABLE t AS SELECT * FROM (VALUES (1,'East','A',10.0,1,DATE '2024-01-01'),(2,'East','B',20.0,2,DATE '2024-01-02'),"
              "(3,'West','A',30.0,3,DATE '2024-01-03'),(4,'West','A',40.0,4,DATE '2024-02-01'),(5,'North','B',50.0,5,DATE '2024-03-01')) v(id,region,cat,sales,qty,d)")
    return c


def run(con, options, cols=COLS):
    sql = extract_sql("t", cols, options)
    cur = con.execute(sql)
    return [x[0] for x in cur.description], cur.fetchall()


def test_no_options_is_select_star():
    assert extract_sql("t", COLS, None) == "SELECT * FROM t"
    assert extract_sql("t", COLS, {}) == "SELECT * FROM t"
    assert extract_sql("t", COLS, {"filters": [], "aggregate": {"enabled": False}, "hideUnused": False}) == "SELECT * FROM t"


def test_filters(con):
    _, rows = run(con, {"filters": [{"field": "region", "op": "in", "values": ["East", "West"]}]})
    assert len(rows) == 4
    _, rows = run(con, {"filters": [{"field": "region", "op": "not_in", "values": ["East"]}, {"field": "cat", "op": "in", "values": ["A"]}]})
    assert [r[0] for r in rows] == [3, 4]
    _, rows = run(con, {"filters": [{"field": "sales", "op": "range", "values": [20, 40]}]})
    assert [r[0] for r in rows] == [2, 3, 4]
    _, rows = run(con, {"filters": [{"field": "sales", "op": "range", "values": [None, 20]}]})
    assert [r[0] for r in rows] == [1, 2]
    _, rows = run(con, {"filters": [{"field": "region", "op": "contains", "values": ["ES"]}]})
    assert [r[0] for r in rows] == [3, 4]
    _, rows = run(con, {"filters": [{"field": "region", "op": "in", "values": ["O'Neil"]}]})
    assert rows == []                                              # quote doubling, no injection


def test_filter_errors():
    for bad in ({"field": "nope", "op": "in", "values": ["x"]}, {"field": "region", "op": "weird", "values": ["x"]}, {"field": "region", "op": "in", "values": list(range(1001))}):
        with pytest.raises(ValueError):
            extract_sql("t", COLS, {"filters": [bad]})
    with pytest.raises(ValueError):
        extract_sql("t", COLS, {"filters": [{"field": "region", "op": "in", "values": ["x'); DROP TABLE t; --"]}, {"field": "id; DROP", "op": "in", "values": [1]}]})


def test_hide_unused_keeps_original_order(con):
    cols, rows = run(con, {"hideUnused": True, "usedFields": ["sales", "region", "ghost"]})
    assert cols == ["region", "sales"] and len(rows) == 5
    cols, rows = run(con, {"hideUnused": True, "usedFields": ["region"], "filters": [{"field": "cat", "op": "in", "values": ["A"]}]})
    assert cols == ["region"] and len(rows) == 3                    # filter column need not be in the output
    with pytest.raises(ValueError):
        extract_sql("t", COLS, {"hideUnused": True, "usedFields": ["ghost"]})


def test_aggregate_to_visible_dimensions(con):
    cols, rows = run(con, {"aggregate": {"enabled": True, "dimensions": ["region"]}})
    assert cols == ["region", "id", "sales", "qty"] or set(cols) == {"region", "id", "sales", "qty"}
    got = {r[cols.index("region")]: r[cols.index("sales")] for r in rows}
    assert got == {"East": 30.0, "West": 70.0, "North": 50.0}
    cols, rows = run(con, {"aggregate": {"enabled": True, "dimensions": ["region", "cat"], "measures": {"sales": "AVG", "qty": "MAX"}}, "hideUnused": True, "usedFields": ["region", "cat", "sales", "qty"]})
    assert set(cols) == {"region", "cat", "sales", "qty"}
    d = {(r[cols.index("region")], r[cols.index("cat")]): (r[cols.index("sales")], r[cols.index("qty")]) for r in rows}
    assert d[("West", "A")] == (35.0, 4)
    with pytest.raises(ValueError):
        extract_sql("t", COLS, {"aggregate": {"enabled": True, "dimensions": ["nope"]}})
    with pytest.raises(ValueError):
        extract_sql("t", COLS, {"aggregate": {"enabled": True, "dimensions": ["region"], "measures": {"sales": "MEDIAN;"}}})


def test_row_limit_and_combination(con):
    _, rows = run(con, {"rowLimit": 2})
    assert len(rows) == 2
    _, rows = run(con, {"filters": [{"field": "region", "op": "in", "values": ["East", "West"]}], "rowLimit": 3})
    assert len(rows) == 3
    with pytest.raises(ValueError):
        extract_sql("t", COLS, {"rowLimit": 0})


def test_dialect_quoting():
    assert '`region`' in extract_sql("t", COLS, {"filters": [{"field": "region", "op": "in", "values": ["a"]}]}, "mysql")
    assert '"region"' in extract_sql("t", COLS, {"filters": [{"field": "region", "op": "in", "values": ["a"]}]}, "postgres")
