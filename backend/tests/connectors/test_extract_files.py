# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import io
import os

import duckdb
import pytest

from chartlane.extracts.files import append_from_file, refresh_from_file
from chartlane.extracts.store import ExtractStore


@pytest.fixture
def store(tmp_path):
    return ExtractStore(str(tmp_path / "ex"))


def seed(store, ds="ds1"):
    tmp = store.tmp_path(ds)
    duckdb.connect().execute("COPY (SELECT * FROM (VALUES (1,'a'),(2,'b')) v(id,name)) TO '%s' (FORMAT PARQUET)" % tmp)
    store.swap(ds, tmp)


def rows(store, ds="ds1"):
    return duckdb.connect().execute("SELECT * FROM read_parquet('%s') ORDER BY id" % store.path(ds)).fetchall()


def test_refresh_replaces_and_creates(store):
    run = refresh_from_file(store, "ds1", b"id,name\n7,x\n8,y\n9,z\n", "new.csv")
    assert run.status == "success" and run.mode == "file_refresh" and run.rows == 3
    assert rows(store) == [(7, "x"), (8, "y"), (9, "z")]
    seed(store)
    refresh_from_file(store, "ds1", b"id,name\n5,q\n", "n.csv")
    assert rows(store) == [(5, "q")]
    assert [r.mode for r in store.runs("ds1")][-1] == "file_refresh"


def test_append_csv_tsv_and_column_order(store):
    seed(store)
    run = append_from_file(store, "ds1", b"name,id\nc,3\nd,4\n", "more.csv")
    assert run.status == "success" and run.mode == "file_append" and run.rows == 4 and run.rows_added == 2
    assert rows(store) == [(1, "a"), (2, "b"), (3, "c"), (4, "d")]
    run = append_from_file(store, "ds1", b"id\tname\n5\te\n", "t.tsv")
    assert run.rows == 5 and run.rows_added == 1


def test_append_parquet_and_xlsx(store, tmp_path):
    seed(store)
    p = tmp_path / "x.parquet"
    duckdb.connect().execute("COPY (SELECT 10 AS id, 'p' AS name) TO '%s' (FORMAT PARQUET)" % p)
    assert append_from_file(store, "ds1", p.read_bytes(), "x.parquet").rows == 3
    import pandas as pd
    buf = io.BytesIO()
    pd.DataFrame({"id": [11], "name": ["xl"]}).to_excel(buf, index=False)
    run = append_from_file(store, "ds1", buf.getvalue(), "x.xlsx")
    assert run.status == "success" and run.rows == 4


def test_append_mismatch_and_missing_extract_keep_old_data(store):
    seed(store)
    for data in (b"id,other\n1,z\n", b"id\n1\n", b"id,name,extra\n1,a,b\n"):
        run = append_from_file(store, "ds1", data, "bad.csv")
        assert run.status == "failed" and run.error
    assert rows(store) == [(1, "a"), (2, "b")]
    assert not [f for f in os.listdir(os.path.dirname(store.path("ds1"))) if ".tmp" in f]
    run = append_from_file(store, "nothing", b"id\n1\n", "a.csv")
    assert run.status == "failed" and "extract" in run.error.lower()


def test_unsupported_type_and_garbage(store):
    with pytest.raises(ValueError):
        refresh_from_file(store, "ds1", b"x", "file.docx")
    run = refresh_from_file(store, "ds1", b"\x00\x01garbage", "bad.parquet")
    assert run.status == "failed" and not store.exists("ds1")
