# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SQL generation and DuckDB execution tests for the model SQL adapter."""

import duckdb
import pytest

from chartlane.connectors.model_sql import (
    logical_table_sql,
    relationship_preview_sql,
    validate_model_sql,
)


COLS = {
    "t1": ["id", "grp", "aval"],
    "t2": ["id", "grp", "bval"],
    "t3": ["id", "cval"],
    "s1": ["id", "amount"],
    "s2": ["id", "amount"],
}


def columns_of(table):
    return COLS[table["id"]]


@pytest.fixture
def db():
    connection = duckdb.connect(":memory:")
    connection.execute("CREATE TABLE a (id INTEGER, grp VARCHAR, aval VARCHAR)")
    connection.execute(
        "INSERT INTO a VALUES (1, 'x', 'A1'), (2, 'x', 'A2'), (3, 'y', 'A3')"
    )
    connection.execute("CREATE TABLE b (id INTEGER, grp VARCHAR, bval VARCHAR)")
    connection.execute(
        "INSERT INTO b VALUES (1, 'x', 'B1'), (2, 'y', 'B2'), (4, 'x', 'B4')"
    )
    connection.execute("CREATE TABLE c (id INTEGER, cval VARCHAR)")
    connection.execute("INSERT INTO c VALUES (1, 'C1'), (2, 'C2'), (5, 'C5')")
    connection.execute("CREATE TABLE sales_2023 (id INTEGER, amount INTEGER)")
    connection.execute("INSERT INTO sales_2023 VALUES (1, 10), (2, 20)")
    connection.execute("CREATE TABLE sales_2024 (id INTEGER, amount INTEGER)")
    connection.execute("INSERT INTO sales_2024 VALUES (3, 30)")
    yield connection
    connection.close()


def join_model(join_type="inner", clauses=None):
    if clauses is None:
        clauses = [{"left": "id", "op": "=", "right": "id"}]
    return {
        "tables": [
            {"id": "t1", "name": "A", "table": "a"},
            {"id": "t2", "name": "B", "table": "b"},
        ],
        "logical": [
            {
                "id": "l1",
                "physical": {
                    "root": "t1",
                    "joins": [
                        {
                            "left": "t1",
                            "right": "t2",
                            "type": join_type,
                            "on": clauses,
                        }
                    ],
                    "unions": [],
                },
            }
        ],
        "relationships": [],
    }


def union_model(union):
    return {
        "tables": [
            {"id": "s1", "name": "sales_2023", "table": "sales_2023"},
            {"id": "s2", "name": "sales_2024", "table": "sales_2024"},
        ],
        "logical": [
            {
                "id": "l1",
                "physical": {
                    "root": union["id"],
                    "joins": [],
                    "unions": [union],
                },
            }
        ],
        "relationships": [],
    }


def relationship_model():
    return {
        "tables": [
            {"id": "t1", "name": "A", "table": "a"},
            {"id": "t2", "name": "B", "table": "b"},
        ],
        "logical": [
            {"id": "l1", "physical": {"root": "t1", "joins": [], "unions": []}},
            {"id": "l2", "physical": {"root": "t2", "joins": [], "unions": []}},
        ],
        "relationships": [
            {
                "from": "l1",
                "to": "l2",
                "on": [{"left": "id", "op": "=", "right": "id"}],
            }
        ],
    }


def test_inner_join_executes_on_duckdb(db):
    rows = db.execute(
        logical_table_sql(join_model(), "l1", columns_of, "duckdb")
    ).fetchall()
    assert len(rows) == 2
    assert {row[0] for row in rows} == {1, 2}


def test_left_join_keeps_unmatched_root_rows(db):
    rows = db.execute(
        logical_table_sql(join_model("left"), "l1", columns_of, "duckdb")
    ).fetchall()
    assert len(rows) == 3
    unmatched = next(row for row in rows if row[0] == 3)
    assert unmatched[3:] == (None, None, None)


def test_right_join_keeps_unmatched_right_rows(db):
    rows = db.execute(
        logical_table_sql(join_model("right"), "l1", columns_of, "duckdb")
    ).fetchall()
    assert len(rows) == 3
    unmatched = next(row for row in rows if row[3] == 4)
    assert unmatched[:3] == (None, None, None)


def test_full_join_keeps_both_unmatched_sides(db):
    rows = db.execute(
        logical_table_sql(join_model("full"), "l1", columns_of, "duckdb")
    ).fetchall()
    assert len(rows) == 4
    assert any(row[0] == 3 and row[3] is None for row in rows)
    assert any(row[0] is None and row[3] == 4 for row in rows)


def test_multi_clause_join(db):
    clauses = [
        {"left": "id", "op": "=", "right": "id"},
        {"left": "grp", "op": "=", "right": "grp"},
    ]
    rows = db.execute(
        logical_table_sql(
            join_model(clauses=clauses), "l1", columns_of, "duckdb"
        )
    ).fetchall()
    assert len(rows) == 1
    assert rows[0][2:] == ("A1", 1, "x", "B1")


def test_non_equi_join(db):
    clauses = [{"left": "id", "op": "<", "right": "id"}]
    rows = db.execute(
        logical_table_sql(
            join_model(clauses=clauses), "l1", columns_of, "duckdb"
        )
    ).fetchall()
    assert len(rows) == 4
    assert all(row[0] < row[3] for row in rows)


def test_nested_joins_a_b_c(db):
    model = join_model()
    model["tables"].append({"id": "t3", "name": "C", "table": "c"})
    model["logical"][0]["physical"]["joins"].append(
        {
            "left": "t2",
            "right": "t3",
            "type": "inner",
            "on": [{"left": "id", "op": "=", "right": "id"}],
        }
    )
    rows = db.execute(
        logical_table_sql(model, "l1", columns_of, "duckdb")
    ).fetchall()
    assert len(rows) == 2
    assert {row[7] for row in rows} == {"C1", "C2"}


def test_manual_union_adds_source_column(db):
    model = union_model(
        {"id": "u1", "tables": ["s1", "s2"], "addSourceColumn": True}
    )
    sql = logical_table_sql(model, "l1", columns_of, "duckdb")
    assert "UNION ALL" in sql
    assert '"Table Name"' in sql
    rows = db.execute(sql).fetchall()
    assert len(rows) == 3
    assert {row[2] for row in rows} == {"sales_2023", "sales_2024"}


def test_wildcard_union_uses_expander_without_mutating_model(db):
    model = union_model(
        {
            "id": "u1",
            "wildcard": {"pattern": "sales_*", "folder": "incoming"},
            "addSourceColumn": False,
        }
    )
    calls = []

    def expand(pattern, folder):
        calls.append((pattern, folder))
        return ["s1", "s2"]

    sql = logical_table_sql(
        model,
        "l1",
        columns_of,
        "duckdb",
        expand_wildcard=expand,
    )
    assert calls == [("sales_*", "incoming")]
    assert len(db.execute(sql).fetchall()) == 3

    original_union = model["logical"][0]["physical"]["unions"][0]
    assert original_union["wildcard"] == {
        "pattern": "sales_*",
        "folder": "incoming",
    }
    assert "tables" not in original_union


def test_mysql_identifier_quoting():
    sql = logical_table_sql(join_model(), "l1", columns_of, "mysql")
    assert "`a`" in sql
    assert "`b`" in sql
    assert "`t0`.`id` = `t1`.`id`" in sql


def test_postgres_identifier_quoting():
    sql = logical_table_sql(join_model(), "l1", columns_of, "postgres")
    assert '"t0"."id" = "t1"."id"' in sql
    assert "`t0`" not in sql


def test_relationship_preview_is_left_joined_and_limited(db):
    sql = relationship_preview_sql(
        relationship_model(), 0, columns_of, "duckdb", 10
    )
    assert "LEFT JOIN" in sql
    assert ") AS l_from" in sql
    assert ") AS l_to" in sql
    assert 'l_from."id" = l_to."id"' in sql
    assert sql.endswith("LIMIT 10")

    rows = db.execute(sql).fetchall()
    assert len(rows) == 3
    assert any(row[0] == 3 and row[3] is None for row in rows)

    limited = relationship_preview_sql(
        relationship_model(), 0, columns_of, "duckdb", 1
    )
    assert len(db.execute(limited).fetchall()) == 1


def test_relationship_preview_quotes_mysql_fields():
    sql = relationship_preview_sql(
        relationship_model(), 0, columns_of, "mysql", 10
    )
    assert "l_from.`id` = l_to.`id`" in sql


@pytest.mark.parametrize(
    "case",
    [
        "root",
        "join",
        "operator",
        "union",
        "relationship",
        "self",
        "join-type",
        "duplicate",
    ],
)
def test_invalid_models_are_rejected(case):
    model = join_model()
    physical = model["logical"][0]["physical"]
    if case == "root":
        physical["root"] = "missing"
    elif case == "join":
        physical["joins"][0]["right"] = "missing"
    elif case == "operator":
        physical["joins"][0]["on"][0]["op"] = "=="
    elif case == "union":
        physical["unions"] = [{"id": "u1", "tables": ["missing"]}]
    elif case == "relationship":
        model["relationships"] = [
            {
                "from": "l1",
                "to": "missing",
                "on": [{"left": "id", "op": "=", "right": "id"}],
            }
        ]
    elif case == "self":
        model["relationships"] = [
            {
                "from": "l1",
                "to": "l1",
                "on": [{"left": "id", "op": "=", "right": "id"}],
            }
        ]
    elif case == "join-type":
        physical["joins"][0]["type"] = "cross"
    else:
        model["tables"].append({"id": "t1", "name": "duplicate"})
    with pytest.raises(ValueError):
        validate_model_sql(model)


def test_unknown_logical_is_rejected():
    with pytest.raises(ValueError, match="unknown logical table"):
        logical_table_sql(join_model(), "missing", columns_of, "duckdb")


def test_wildcard_requires_expander_and_checks_expanded_ids():
    model = union_model(
        {"id": "u1", "wildcard": {"pattern": "sales_*"}}
    )
    with pytest.raises(ValueError, match="^wildcard unions need an expander$"):
        logical_table_sql(model, "l1", columns_of, "duckdb")
    with pytest.raises(ValueError, match="unknown union table"):
        logical_table_sql(
            model,
            "l1",
            columns_of,
            "duckdb",
            expand_wildcard=lambda pattern, folder: ["unknown"],
        )


def test_invalid_preview_arguments_are_rejected():
    model = relationship_model()
    with pytest.raises(ValueError):
        relationship_preview_sql(model, 4, columns_of, "duckdb", 10)
    with pytest.raises(ValueError):
        relationship_preview_sql(model, 0, columns_of, "duckdb", -1)


def test_join_calculation_operand_validates_but_a_relationship_needs_columns():
    validate_model_sql(join_model(clauses=[{"left": {"formula": "[id] * 1"}, "op": "=", "right": "id"}]))
    with pytest.raises(ValueError):
        validate_model_sql(join_model(clauses=[{"left": {"formula": " "}, "op": "=", "right": "id"}]))
    bad = relationship_model()
    bad["relationships"][0]["on"][0]["left"] = {"formula": "[id]"}
    with pytest.raises(ValueError):
        validate_model_sql(bad)
