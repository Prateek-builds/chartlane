# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The Data Interpreter for Excel uploads: title rows and merged headers are cleaned before the table is read."""
import io

import pandas as pd
import pytest

from chartlane.data import store


@pytest.fixture(autouse=True)
def isolated_chartlane_home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "100")
    store.reset()
    yield
    store.reset()


def messy_workbook() -> bytes:
    rows = [
        ["Quarterly sales report", None, None, None],
        [None, None, None, None],
        ["Region", "Sales", None, "Notes"],
        ["East", 10, 11, "a"],
        ["West", 20, 21, "b"],
    ]
    buffer = io.BytesIO()
    pd.DataFrame(rows).to_excel(buffer, header=False, index=False, engine="openpyxl")
    return buffer.getvalue()


def columns_of(datasource_id):
    engine = store.get_engine(datasource_id)
    columns, rows = engine.execute("SELECT * FROM %s" % engine.relation)
    return columns, rows


def test_without_the_interpreter_the_title_row_becomes_the_header():
    ds = store.add_upload("sales.xlsx", messy_workbook())
    columns, _ = columns_of(ds["id"])
    assert columns[0] == "Quarterly sales report"


def test_the_interpreter_skips_title_rows_and_fills_merged_header_cells():
    ds = store.add_upload("sales.xlsx", messy_workbook(), interpreter=True)
    columns, rows = columns_of(ds["id"])
    assert columns == ["Region", "Sales", "Sales 2", "Notes"]
    assert [tuple(row) for row in rows] == [("East", 10, 11, "a"), ("West", 20, 21, "b")]
