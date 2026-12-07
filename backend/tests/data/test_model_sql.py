# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Physical model: joins and unions of a logical table, compiled to one SELECT (Sheet Spec v0.4). Oracle: hand-written SQL on DuckDB."""
import pytest
import duckdb

from chartlane.data.model_sql import logical_sql


def con():
    c = duckdb.connect()
    c.execute("CREATE TABLE customers(id INTEGER, name VARCHAR, region VARCHAR)")
    c.execute("INSERT INTO customers VALUES (1,'Ann','East'),(2,'Bob','West'),(3,'Cy','East'),(4,'Di',NULL)")
    c.execute("CREATE TABLE orders(id INTEGER, cust_id INTEGER, amount DOUBLE)")
    c.execute("INSERT INTO orders VALUES (10,1,100),(11,1,50),(12,2,70),(13,9,5)")
    c.execute("CREATE TABLE tiers(tier VARCHAR, min_amt DOUBLE)")
    c.execute("INSERT INTO tiers VALUES ('small',0),('big',60)")
    c.execute("CREATE TABLE t1(a INTEGER, b VARCHAR)")
    c.execute("INSERT INTO t1 VALUES (1,'x'),(2,'y')")
    c.execute("CREATE TABLE t2(b VARCHAR, c DOUBLE)")
    c.execute("INSERT INTO t2 VALUES ('z',9.5)")
    return c


TABLES = [{"id": "c", "name": "customers", "table": "customers"}, {"id": "o", "name": "orders", "table": "orders"},
          {"id": "t", "name": "tiers", "table": "tiers"}, {"id": "u1", "name": "t1", "table": "t1"}, {"id": "u2", "name": "t2", "table": "t2"}]


def columns_of(table):
    return {"customers": [("id", "integer"), ("name", "string"), ("region", "string")], "orders": ["id", "cust_id", "amount"], "tiers": ["tier", "min_amt"],
            "t1": ["a", "b"], "t2": ["b", "c"]}[table["table"]]


def run(physical, logical_id="L", c=None):
    model = {"tables": TABLES, "logical": [{"id": logical_id, "physical": physical}]}
    sql = logical_sql(model, logical_id, columns_of, "duckdb")
    cur = (c or con()).execute(sql)
    return [d[0] for d in cur.description], sorted(cur.fetchall(), key=lambda r: [(v is None, str(v)) for v in r])


def srt(rows):
    return sorted(rows, key=lambda r: [(v is None, str(v)) for v in r])


def join(kind):
    return {"root": "c", "joins": [{"left": "c", "right": "o", "type": kind, "on": [{"left": "id", "op": "=", "right": "cust_id"}]}]}


@pytest.mark.parametrize("kind,expected", [
    ("inner", "SELECT c.*, o.id, o.cust_id, o.amount FROM customers c JOIN orders o ON c.id = o.cust_id"),
    ("left", "SELECT c.*, o.id, o.cust_id, o.amount FROM customers c LEFT JOIN orders o ON c.id = o.cust_id"),
    ("right", "SELECT c.*, o.id, o.cust_id, o.amount FROM customers c RIGHT JOIN orders o ON c.id = o.cust_id"),
    ("full", "SELECT c.*, o.id, o.cust_id, o.amount FROM customers c FULL JOIN orders o ON c.id = o.cust_id"),
])
def test_join_types_match_plain_sql_and_duplicate_columns_are_renamed(kind, expected):
    cols, rows = run(join(kind))
    assert cols == ["id", "name", "region", "id (orders)", "cust_id", "amount"]
    assert rows == srt(con().execute(expected).fetchall())


def test_multi_clause_and_non_equal_joins():
    cols, rows = run({"root": "o", "joins": [{"left": "o", "right": "t", "type": "inner", "on": [{"left": "amount", "op": ">=", "right": "min_amt"}]}]})
    assert cols == ["id", "cust_id", "amount", "tier", "min_amt"]
    assert rows == srt(con().execute("SELECT o.*, t.* FROM orders o JOIN tiers t ON o.amount >= t.min_amt").fetchall())
    both = {"root": "c", "joins": [{"left": "c", "right": "o", "type": "left",
                                    "on": [{"left": "id", "op": "=", "right": "cust_id"}, {"left": "id", "op": "!=", "right": "id"}]}]}
    _, rows = run(both)
    assert rows == srt(con().execute("SELECT c.*, o.id, o.cust_id, o.amount FROM customers c LEFT JOIN orders o ON c.id = o.cust_id AND c.id != o.id").fetchall())


def test_chain_of_joins_and_a_join_calculation():
    physical = {"root": "c", "joins": [
        {"left": "c", "right": "o", "type": "left", "on": [{"left": "id", "op": "=", "right": "cust_id"}]},
        {"left": "o", "right": "t", "type": "left", "on": [{"left": "amount", "op": ">=", "right": "min_amt"}]}]}
    cols, rows = run(physical)
    assert cols[-2:] == ["tier", "min_amt"]
    assert len(rows) == 7
    calc = {"root": "c", "joins": [{"left": "c", "right": "o", "type": "inner", "on": [{"left": {"formula": "[id] * 1"}, "op": "=", "right": "cust_id"}]}]}
    assert run(calc)[1] == run(join("inner"))[1]


def test_manual_union_adds_the_table_name_column_and_aligns_by_name():
    cols, rows = run({"root": "un", "unions": [{"id": "un", "tables": ["u1", "u2"], "addSourceColumn": True}]})
    assert cols == ["a", "b", "c", "Table Name"]
    assert rows == srt([(1, "x", None, "t1"), (2, "y", None, "t1"), (None, "z", 9.5, "t2")])
    plain = run({"root": "un", "unions": [{"id": "un", "tables": ["u1", "u2"], "addSourceColumn": False}]})
    assert plain[0] == ["a", "b", "c"]


def test_a_union_can_be_joined(tmp_path):
    physical = {"root": "c", "unions": [{"id": "un", "tables": ["u1", "u2"], "addSourceColumn": False}],
                "joins": [{"left": "c", "right": "un", "type": "inner", "on": [{"left": "id", "op": "=", "right": "a"}]}]}
    cols, rows = run(physical)
    assert [r[0] for r in rows] == [1, 2] and cols[:3] == ["id", "name", "region"]


def test_wildcard_union_reads_the_files_and_names_them(tmp_path):
    (tmp_path / "sales_2023.csv").write_text("k,v\n1,10\n2,20\n")
    (tmp_path / "sales_2024.csv").write_text("k,v,w\n3,30,a\n")
    (tmp_path / "other.csv").write_text("k,v\n9,9\n")
    cols, rows = run({"root": "w", "unions": [{"id": "w", "wildcard": {"pattern": "sales_*.csv", "folder": str(tmp_path)}, "addSourceColumn": True}]})
    assert set(cols) == {"k", "v", "w", "Table Name"}
    got = {(r[cols.index("k")], r[cols.index("Table Name")]) for r in rows}
    assert got == {(1, "sales_2023"), (2, "sales_2023"), (3, "sales_2024")}


def test_unsupported_shapes_are_clear_errors():
    with pytest.raises(ValueError, match="join type"):
        run({"root": "c", "joins": [{"left": "c", "right": "o", "type": "cross", "on": []}]})
    with pytest.raises(ValueError, match="operator"):
        run({"root": "c", "joins": [{"left": "c", "right": "o", "type": "inner", "on": [{"left": "id", "op": "~", "right": "cust_id"}]}]})
    with pytest.raises(ValueError, match="unknown"):
        logical_sql({"tables": TABLES, "logical": []}, "nope", columns_of, "duckdb")
    with pytest.raises(ValueError, match="wildcard"):
        logical_sql({"tables": TABLES, "logical": [{"id": "L", "physical": {"root": "w", "unions": [
            {"id": "w", "wildcard": {"pattern": "*.csv", "folder": "/x"}}]}}]}, "L", columns_of, "postgres")


# ---- custom SQL of a model table is native to its database: bound untouched, never re-rendered ----------------------------------------------------
MYSQL_NATIVE = "SELECT @n := id AS id, name FROM customers /*+ MAX_EXECUTION_TIME(1000) */ WHERE name <=> 'Ann'"
TRINO_NATIVE = "SELECT TRY(CAST(a AS INTEGER)) AS a, element_at(m, 'k') AS b FROM t1 WHERE contains(arr, 1) AND x IS DISTINCT FROM 2"


@pytest.mark.parametrize("dialect,native", [("mysql", MYSQL_NATIVE), ("trino", TRINO_NATIVE)])
def test_custom_sql_tables_pass_through_untouched(dialect, native):
    tables = [{"id": "x", "name": "x", "custom_sql": native}, {"id": "y", "name": "y", "custom_sql": native + ";"}]
    cols = lambda table: [("id", "integer"), ("a", "integer"), ("b", "string")]
    model = {"tables": tables, "logical": [
        {"id": "J", "physical": {"root": "x", "joins": [{"left": "x", "right": "y", "type": "left", "on": [{"left": "id", "op": "=", "right": "id"}]}]}},
        {"id": "U", "physical": {"root": "un", "unions": [{"id": "un", "tables": ["x", "y"], "addSourceColumn": True}]}}]}
    for logical in ("J", "U"):
        sql = logical_sql(model, logical, cols, dialect)
        assert "(%s)" % native in sql, sql                      # the text appears verbatim inside the subquery parentheses
    assert ";)" not in logical_sql(model, "J", cols, dialect)  # a trailing semicolon is dropped, nothing else is changed
