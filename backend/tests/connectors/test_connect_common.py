# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Unit tests for the shared connect API helpers."""

import datetime as dt
from decimal import Decimal

import pytest

from chartlane.connectors.connect_common import (
    ConnectionIn,
    clean_error,
    json_safe,
    relation_for,
    spec_from,
)


def test_spec_from_maps_fields_and_rejects_unknown_kind():
    conn = ConnectionIn(
        kind="postgres",
        host="db.internal",
        port=5432,
        database="analytics",
        schema="reporting",
        secretRef="env:OLD",
        identity="initial_sql",
        initialSql="SET search_path TO reporting",
        options={"ssl": True},
    )

    spec = spec_from(conn, "env:NEW")

    assert spec.kind == "postgres"
    assert spec.host == "db.internal"
    assert spec.port == 5432
    assert spec.database == "analytics"
    assert spec.schema == "reporting"
    assert spec.secret_ref == "env:NEW"
    assert spec.identity == "initial_sql"
    assert spec.initial_sql == "SET search_path TO reporting"
    assert spec.options == {"ssl": True}

    with pytest.raises(ValueError, match="Unknown connector kind"):
        spec_from(ConnectionIn(kind="oracle"))


def test_relation_for_quotes_duckdb_identifiers():
    assert (
        relation_for("duckdb", "main.people", "", {})
        == '"main"."people"'
    )


def test_relation_for_quotes_postgres_identifiers():
    assert (
        relation_for("postgres", "public.Orders", "", {})
        == '"public"."Orders"'
    )


def test_relation_for_quotes_mysql_identifiers():
    assert (
        relation_for("mysql", "shop.order items", "", {})
        == "`shop`.`order items`"
    )


def test_relation_for_substitutes_custom_sql_parameters():
    relation = relation_for(
        "postgres",
        "",
        "SELECT * FROM events WHERE id = <Parameters.X>",
        {"X": 5},
    )

    assert relation == "(SELECT * FROM events WHERE id = 5) AS t"


def test_relation_for_missing_parameter_names_the_parameter():
    with pytest.raises(ValueError) as caught:
        relation_for(
            "duckdb",
            "",
            "SELECT <Parameters.MissingValue>",
            {},
        )

    assert "MissingValue" in str(caught.value)


def test_json_safe_converts_database_values():
    moment = dt.datetime(2024, 1, 2, 3, 4, 5)

    assert json_safe(moment) == "2024-01-02T03:04:05"
    assert json_safe(moment.date()) == "2024-01-02"
    assert json_safe(Decimal("1.25")) == 1.25
    assert json_safe(b"\x00\xff") == "00ff"
    assert json_safe(complex(1, 2)) == "(1+2j)"
    assert json_safe(None) is None
    assert json_safe("unchanged") == "unchanged"


def test_clean_error_removes_password_and_user_and_limits_length():
    conn = ConnectionIn(
        kind="postgres",
        user="alice",
        password="s3cret",
    )
    error = RuntimeError(
        "login for alice failed with s3cret " + ("x" * 400)
    )

    cleaned = clean_error(error, conn)

    assert "alice" not in cleaned
    assert "s3cret" not in cleaned
    assert len(cleaned) == 300


def test_preview_keeps_custom_sql_native_for_the_database():
    """MySQL @session_variables in custom SQL must reach MySQL untouched (the DuckDB transpiler turns @x into ABS(x))."""
    from chartlane.connectors.connect_common import preview_sql
    sql = preview_sql("mysql", "", "SELECT @viewer AS v, `Order Date` FROM t WHERE a = <Parameters.N>", {"N": 5}, 11)
    assert "SELECT @viewer AS v, `Order Date` FROM t WHERE a = 5" in sql and "ABS(" not in sql
    assert sql.rstrip().endswith("LIMIT 11")
    pg = preview_sql("postgres", "", "SELECT current_setting('app.v') AS v", {}, 3)
    assert "current_setting('app.v')" in pg and pg.rstrip().endswith("LIMIT 3")
    tbl = preview_sql("postgres", "public.orders", "", {}, 3)
    assert '"public"."orders"' in tbl or "public.orders" in tbl
    import pytest
    with pytest.raises(ValueError):
        preview_sql("mysql", "t", "SELECT 1", {}, 3)
