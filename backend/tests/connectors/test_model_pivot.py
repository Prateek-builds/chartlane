# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pivot (Tableau's Pivot): columns become Pivot Field Names / Pivot Field Values rows, in the model's physical layer."""
import duckdb
import pytest

from chartlane.connectors.model_sql import validate_model_sql
from chartlane.data.model_sql import logical_sql

COLS = {"sales": [("region", "string"), ("q1", "bigint"), ("q2", "bigint"), ("note", "string")]}


def _model(pivot, joins=None):
    return {
        "tables": [{"id": "t1", "name": "sales", "table": "sales"}, {"id": "t2", "name": "people", "table": "people"}],
        "logical": [{"id": "l1", "physical": {"root": "t1", "joins": joins or [], "unions": [], "pivots": [pivot]}}],
        "relationships": [],
    }


def _sql(pivot, dialect="duckdb", cols=COLS, joins=None):
    cols = dict(cols, people=[("region", "string"), ("manager", "string")])
    return logical_sql(_model(pivot, joins), "l1", lambda t: cols[t["table"]] if isinstance(t, dict) else cols[t], dialect)


@pytest.fixture
def con():
    c = duckdb.connect()
    c.execute("CREATE TABLE sales AS SELECT * FROM (VALUES ('E',1,2,'a'),('W',3,4,'b')) v(region,q1,q2,note)")
    c.execute("CREATE TABLE people AS SELECT * FROM (VALUES ('E','Ann'),('W','Bo')) v(region,manager)")
    return c


def test_pivot_turns_columns_into_name_and_value_rows(con):
    rows = con.execute(_sql({"id": "p1", "columns": ["q1", "q2"]})).fetchall()
    cols = [d[0] for d in con.execute(_sql({"id": "p1", "columns": ["q1", "q2"]})).description]
    assert cols == ["region", "note", "Pivot Field Names", "Pivot Field Values"]
    assert sorted(rows) == [("E", "a", "q1", 1), ("E", "a", "q2", 2), ("W", "b", "q1", 3), ("W", "b", "q2", 4)]


def test_pivot_fields_can_be_renamed(con):
    out = con.execute(_sql({"id": "p1", "columns": ["q1", "q2"], "names": "Quarter", "values": "Amount"}))
    assert [d[0] for d in out.description] == ["region", "note", "Quarter", "Amount"]


def test_pivot_of_mixed_types_casts_values_to_text(con):
    mixed = {"sales": [("region", "string"), ("q1", "bigint"), ("q2", "bigint"), ("note", "string")]}
    sql = _sql({"id": "p1", "columns": ["q1", "note"]}, cols=mixed)
    assert "CAST(" in sql
    assert sorted(con.execute(sql).fetchall())[0][-1] in ("1", "a")


def test_pivot_then_join_still_joins_on_kept_columns(con):
    joins = [{"left": "t1", "right": "t2", "type": "inner", "on": [{"left": "region", "op": "=", "right": "region"}]}]
    rows = con.execute(_sql({"id": "p1", "columns": ["q1", "q2"]}, joins=joins)).fetchall()
    assert len(rows) == 4 and {r[-1] for r in rows} == {"Ann", "Bo"}


@pytest.mark.parametrize("dialect", ["postgres", "trino", "mysql", "duckdb"])
def test_pivot_is_plain_union_all_on_every_dialect(dialect):
    sql = _sql({"id": "p1", "columns": ["q1", "q2"]}, dialect=dialect)
    assert "UNION ALL" in sql and "UNPIVOT" not in sql.upper()
    assert sql.count("SELECT") >= 3


def test_pivot_errors():
    with pytest.raises(ValueError, match="unknown pivot column"):
        _sql({"id": "p1", "columns": ["nope"]})
    with pytest.raises(ValueError, match="clash"):
        _sql({"id": "p1", "columns": ["q1", "q2"], "names": "region"})
    with pytest.raises(ValueError, match="at least one"):
        _sql({"id": "p1", "columns": []})


def test_pivot_is_validated_in_the_model_contract():
    validate_model_sql(_model({"id": "p1", "columns": ["q1", "q2"]}))
    with pytest.raises(ValueError, match="list of column names"):
        validate_model_sql(_model({"id": "p1", "columns": "q1"}))
    with pytest.raises(ValueError, match="field name"):
        validate_model_sql(_model({"id": "p1", "columns": ["q1"], "names": ""}))
