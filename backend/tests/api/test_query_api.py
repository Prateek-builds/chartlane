# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import sys
import types

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.api.query import router
from chartlane.compiler.errors import FormulaError
from chartlane.data import store


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    store.reset()

    app = FastAPI()
    app.include_router(router)
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        store.reset()


def _validate(client, formula, **extra):
    payload = {
        "datasource": "ds_sample_sales",
        "formula": formula,
        "calcs": [],
        "parameters": [],
    }
    payload.update(extra)
    response = client.post("/api/calc/validate", json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def _install_sheet_stub(monkeypatch, compile_sheet):
    """/api/query goes through chartlane.api.query_runner.run_sheet (the engine entry point): stub it with the old 4-argument compile_sheet."""
    import chartlane.api.query_runner as runner

    def run_sheet(workbook, sheet, datasource, viewer=None, parameter_values=None, selection=None, **kw):
        return compile_sheet(workbook, sheet, parameter_values, selection)

    monkeypatch.setattr(runner, "run_sheet", run_sheet)


def test_calc_validate_accepts_scalar_aggregate_and_table_calc_formulas(client):
    ratio = _validate(client, "SUM([Sales]) / SUM([Profit])")
    assert ratio["ok"] is True
    assert ratio["type"] == "real"
    assert ratio["role"] == "measure"
    assert ratio["isAggregate"] is True
    assert ratio["error"] is None

    conditional = _validate(client, 'IF [Region]="East" THEN 1 END')
    assert conditional["ok"] is True
    assert conditional["type"] == "integer"
    assert conditional["isAggregate"] is False
    assert conditional["error"] is None

    table_calc = _validate(client, "RUNNING_SUM(SUM([Sales]))")
    assert table_calc["ok"] is True, table_calc
    assert table_calc["isAggregate"] is True
    assert table_calc["error"] is None


def test_calc_validate_builds_calc_and_parameter_context(client):
    result = _validate(
        client,
        "[Margin] + [Parameters].[Top N]",
        calcs=[{"name": "Margin", "formula": "SUM([Profit])"}],
        parameters=[{"name": "Top N", "type": "integer", "value": 5}],
    )
    assert result["ok"] is True, result
    assert result["role"] == "measure"
    assert result["isAggregate"] is True
    assert result["error"] is None


def test_calc_validate_reports_unknown_field_and_position(client):
    formula = "SUM([Sales]) + [No Such Field]"
    result = _validate(client, formula)

    assert result["ok"] is False
    assert result["type"] is None
    assert result["error"]["message"] == "Unknown field [No Such Field]"
    assert isinstance(result["error"]["pos"], int)
    assert 0 < result["error"]["pos"] < len(formula)


def test_functions_returns_sorted_complete_catalog(client):
    response = client.get("/api/functions")
    assert response.status_code == 200, response.text

    functions = response.json()
    assert len(functions) >= 120
    required = {"name", "category", "syntax", "description"}
    assert all(set(item) == required for item in functions)
    assert functions == sorted(
        functions,
        key=lambda item: (item["category"], item["name"]),
    )


def test_query_calls_lazily_imported_sheet_compiler(client, monkeypatch):
    calls = []
    compiled = {
        "columns": [],
        "rows": [["East", 12345.6]],
        "measureNames": [],
        "totals": {"grand": [], "sub": []},
        "sql": "SELECT 1",
        "ms": 7,
        "warnings": [],
    }

    def compile_sheet(workbook, sheet, parameter_values, selection):
        calls.append((workbook, sheet, parameter_values, selection))
        return compiled

    _install_sheet_stub(monkeypatch, compile_sheet)
    payload = {
        "workbook": {"datasources": [], "calcs": [], "parameters": []},
        "sheet": {"name": "Sheet 1", "columns": [], "rows": []},
        "parameterValues": {"Top N": 10},
        "selection": {"Region": ["East", "West"]},
    }
    response = client.post("/api/query", json=payload)

    assert response.status_code == 200, response.text
    assert response.json() == compiled
    assert calls == [
        (
            payload["workbook"],
            payload["sheet"],
            payload["parameterValues"],
            payload["selection"],
        )
    ]


def test_query_turns_formula_error_into_bad_request(client, monkeypatch):
    def compile_sheet(workbook, sheet, parameter_values, selection):
        raise FormulaError("bad", 3)

    _install_sheet_stub(monkeypatch, compile_sheet)
    response = client.post(
        "/api/query",
        json={"workbook": {}, "sheet": {}},
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "bad", "pos": 3}


def test_query_turns_value_error_into_bad_request(client, monkeypatch):
    def compile_sheet(workbook, sheet, parameter_values, selection):
        raise ValueError("invalid sheet")

    _install_sheet_stub(monkeypatch, compile_sheet)
    response = client.post(
        "/api/query",
        json={"workbook": {}, "sheet": {}},
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "invalid sheet"}
