# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import datetime as dt
import os

import duckdb
import pytest

from chartlane.connectors.base import ConnectionSpec, ConnectorError
from chartlane.connectors.registry import create_connector
from chartlane.extracts.refresh import refresh_extract
from chartlane.extracts.select import choose_source, open_extract_engine
from chartlane.extracts.store import ExtractStore


@pytest.fixture
def src(tmp_path):
    c = create_connector(ConnectionSpec(kind="duckdb", database=":memory:"))
    c.connect()
    c.execute("CREATE TABLE orders AS SELECT * FROM (VALUES (1, 'a', DATE '2024-01-01'), (2, 'b', DATE '2024-01-02')) v(id, name, d)")
    return c


@pytest.fixture
def store(tmp_path):
    return ExtractStore(str(tmp_path / "extracts"))


def parquet_rows(path):
    return duckdb.connect().execute("SELECT * FROM read_parquet('%s') ORDER BY id" % path).fetchall()


def test_full_refresh_writes_parquet_and_run_record(src, store):
    run = refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="full")
    assert run.status == "success" and run.rows == 2 and run.mode == "full" and run.error is None
    assert run.finished >= run.started and run.seconds >= 0
    assert parquet_rows(store.path("ds1")) == [(1, "a", dt.date(2024, 1, 1)), (2, "b", dt.date(2024, 1, 2))]
    assert store.runs("ds1")[-1].status == "success"
    assert store.exists("ds1") and not store.exists("other")


def test_full_refresh_replaces_data_atomically(src, store):
    refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="full")
    src.execute("DELETE FROM orders WHERE id = 1")
    refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="full")
    assert [r[0] for r in parquet_rows(store.path("ds1"))] == [2]
    leftovers = [f for f in os.listdir(os.path.dirname(store.path("ds1"))) if f.endswith(".tmp") or ".tmp" in f]
    assert leftovers == []


def test_incremental_appends_only_new_rows(src, store):
    refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental", key="id")
    src.execute("INSERT INTO orders VALUES (3, 'c', DATE '2024-01-03'), (4, 'd', DATE '2024-01-04')")
    run = refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental", key="id")
    assert run.status == "success" and run.mode == "incremental" and run.rows == 4 and run.rows_added == 2
    assert [r[0] for r in parquet_rows(store.path("ds1"))] == [1, 2, 3, 4]
    run = refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental", key="id")
    assert run.rows == 4 and run.rows_added == 0


def test_incremental_by_date_key(src, store):
    refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental", key="d")
    src.execute("INSERT INTO orders VALUES (9, 'z', DATE '2024-02-01')")
    run = refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental", key="d")
    assert run.rows_added == 1 and run.rows == 3


def test_incremental_without_key_or_missing_column_fails_cleanly(src, store):
    run = refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental")
    assert run.status == "failed" and "key" in run.error.lower()
    refresh_extract(store, "ds2", src, "SELECT * FROM orders", mode="full")
    run = refresh_extract(store, "ds2", src, "SELECT * FROM orders", mode="incremental", key="nope")
    assert run.status == "failed"
    assert len(parquet_rows(store.path("ds2"))) == 2


def test_failed_refresh_keeps_old_extract(src, store):
    refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="full")
    before = parquet_rows(store.path("ds1"))
    run = refresh_extract(store, "ds1", src, "SELECT * FROM no_such_table", mode="full")
    assert run.status == "failed" and run.error
    assert parquet_rows(store.path("ds1")) == before
    runs = store.runs("ds1")
    assert [r.status for r in runs] == ["success", "failed"]


def test_incremental_first_run_is_full_and_runs_persist(src, store):
    run = refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="incremental", key="id")
    assert run.status == "success" and run.rows == 2 and run.rows_added == 2
    again = ExtractStore(store.root)
    assert again.runs("ds1")[0].rows == 2


def test_choose_source_and_engine(src, store):
    live = choose_source(store, "ds1", prefer="auto")
    assert live.kind == "live" and live.relation is None
    refresh_extract(store, "ds1", src, "SELECT * FROM orders", mode="full")
    s = choose_source(store, "ds1", prefer="auto")
    assert s.kind == "extract" and "read_parquet" in s.relation
    assert choose_source(store, "ds1", prefer="live").kind == "live"
    with pytest.raises(ConnectorError):
        choose_source(store, "nope", prefer="extract")
    eng = open_extract_engine(store, "ds1")
    cols, rows = eng.execute("SELECT COUNT(*) FROM %s" % eng.relation)
    assert rows[0][0] == 2
    assert eng.dialect == "duckdb"
