# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Reference test.

Found on main d71be9d: a sheet with a data source but no pills (what the editor holds before the user drops a
field) gets HTTP 400 'Sheet SQL failed: Parser Error: SELECT clause without selection list'. Tableau shows an empty
view. A sheet with no columns, rows, marks pills, filters-only or measure values must answer 200 with
columns == [] and rows == [] (no SQL is run), so the viewer, exports and subscriptions of an empty sheet do not error."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.api.query import router
from chartlane.data import store


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "500")
    store.reset()
    app = FastAPI()
    app.include_router(router)
    try:
        with TestClient(app) as c:
            yield c
    finally:
        store.reset()


def _sheet(**k):
    s = {"datasource": "ds_sample_sales", "columns": [], "rows": [], "marks": {"type": "bar"}, "filters": [], "sort": [],
         "totals": {"grandRow": False, "grandColumn": False, "subtotals": False}}
    s.update(k)
    return s


def _wb():
    return {"datasources": [{"id": "ds_sample_sales", "name": "Sample Sales"}], "calcs": [], "parameters": []}


def test_empty_sheet_is_an_empty_result(client):
    r = client.post("/api/query", json={"workbook": _wb(), "sheet": _sheet()})
    assert r.status_code == 200, r.text
    assert r.json()["rows"] == [] and r.json()["columns"] == []


def test_filters_only_sheet_is_still_empty(client):
    f = {"kind": "categorical", "field": {"field": "Region", "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None}, "values": ["East"]}
    r = client.post("/api/query", json={"workbook": _wb(), "sheet": _sheet(filters=[f])})
    assert r.status_code == 200, r.text
    assert r.json()["rows"] == []
