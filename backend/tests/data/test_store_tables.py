# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Tests for the Parquet-backed table store."""

import duckdb
import pytest

from chartlane.data import store_tables


@pytest.fixture(autouse=True)
def isolated_chartlane_home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    store_tables.reset_readers()
    yield tmp_path
    store_tables.reset_readers()


def test_publish_read_replace_and_drop(isolated_chartlane_home):
    with store_tables.scratch() as con:
        con.execute(
            "CREATE TABLE sales AS "
            "SELECT * FROM (VALUES (1, 'one'), (2, 'two')) "
            "AS values_table(id, label)"
        )
        assert store_tables.publish_table(con, "sales") == 2

    expected_path = isolated_chartlane_home / "tables" / "sales.parquet"
    assert store_tables.table_path("sales") == expected_path
    assert expected_path.is_file()
    assert store_tables.table_exists("sales")
    assert store_tables.list_tables() == {"sales"}

    engine = store_tables.reader_engine("sales")
    _, rows = engine.execute(
        "SELECT COUNT(*) FROM %s" % engine.relation
    )
    assert rows == [[2]]

    _, rows = engine.execute(
        "SELECT label FROM %s ORDER BY id" % engine.relation
    )
    assert rows == [["one"], ["two"]]

    with store_tables.scratch() as con:
        con.execute(
            "CREATE TABLE sales AS "
            "SELECT * FROM (VALUES "
            "(10, 'ten'), (20, 'twenty'), (30, 'thirty')) "
            "AS values_table(id, label)"
        )
        assert store_tables.publish_table(con, "sales") == 3

    # The existing engine re-reads the relation and observes the atomic swap.
    _, rows = engine.execute(
        "SELECT id, label FROM %s ORDER BY id" % engine.relation
    )
    assert rows == [[10, "ten"], [20, "twenty"], [30, "thirty"]]
    assert store_tables.list_tables() == {"sales"}

    store_tables.drop_table("sales")
    assert not store_tables.table_exists("sales")
    assert store_tables.list_tables() == set()

    # Dropping an absent table is harmless, but acquiring a reader is not.
    store_tables.drop_table("sales")
    with pytest.raises(KeyError) as caught:
        store_tables.reader_engine("sales")
    assert caught.value.args == ("sales",)


def test_migrate_legacy_and_second_call_is_noop(isolated_chartlane_home):
    legacy = isolated_chartlane_home / "extracts.duckdb"
    con = duckdb.connect(str(legacy))
    try:
        con.execute(
            "CREATE TABLE alpha AS "
            "SELECT * FROM (VALUES (1, 'a'), (2, 'b')) "
            "AS values_table(id, label)"
        )
        con.execute(
            "CREATE TABLE beta AS "
            "SELECT * FROM (VALUES (5), (6), (7)) AS values_table(value)"
        )
    finally:
        con.close()

    store_tables.migrate_legacy()

    migrated = isolated_chartlane_home / "extracts.duckdb.migrated"
    assert not legacy.exists()
    assert migrated.is_file()
    assert store_tables.list_tables() == {"alpha", "beta"}
    assert store_tables.table_path("alpha").is_file()
    assert store_tables.table_path("beta").is_file()

    alpha = store_tables.reader_engine("alpha")
    _, rows = alpha.execute(
        "SELECT id, label FROM %s ORDER BY id" % alpha.relation
    )
    assert rows == [[1, "a"], [2, "b"]]

    beta = store_tables.reader_engine("beta")
    _, rows = beta.execute(
        "SELECT COUNT(*), SUM(value) FROM %s" % beta.relation
    )
    assert rows == [[3, 18]]

    paths = (
        migrated,
        store_tables.table_path("alpha"),
        store_tables.table_path("beta"),
    )
    before = {path.name: path.read_bytes() for path in paths}

    store_tables.migrate_legacy()

    assert not legacy.exists()
    assert store_tables.list_tables() == {"alpha", "beta"}
    assert {path.name: path.read_bytes() for path in paths} == before
