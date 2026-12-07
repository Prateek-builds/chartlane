# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""End-to-end HTTP tests for the demo workbooks and the public API."""

import copy
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient


_BACKEND_ROOT = Path(__file__).resolve().parents[2]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

_REPO_ROOT = _BACKEND_ROOT.parent
_DEMO_WORKBOOK_DIR = _REPO_ROOT / "demo" / "workbooks"


def _load_demo_workbooks() -> List[Tuple[str, Dict[str, Any]]]:
    paths = sorted(_DEMO_WORKBOOK_DIR.glob("*.json"))
    if not paths:
        raise RuntimeError(f"No demo workbooks found in {_DEMO_WORKBOOK_DIR}")

    workbooks: List[Tuple[str, Dict[str, Any]]] = []
    for path in paths:
        workbook = json.loads(path.read_text(encoding="utf-8"))
        workbooks.append((workbook["name"], workbook))
    return workbooks


# These are deliberately built during collection, so every demo JSON file and
# every sheet in every file gets its own test case.
_WORKBOOKS = _load_demo_workbooks()
_WORKBOOK_CASES = [
    pytest.param(workbook_name, workbook, id=workbook_name)
    for workbook_name, workbook in _WORKBOOKS
]
_SHEET_CASES = [
    pytest.param(
        workbook_name,
        sheet_name,
        workbook,
        id=f"{workbook_name}::{sheet_name}",
    )
    for workbook_name, workbook in _WORKBOOKS
    for sheet_name in workbook.get("sheets", {})
]


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    chartlane_home = tmp_path_factory.mktemp("chartlane_demo_e2e_home")
    os.environ["CHARTLANE_HOME"] = str(chartlane_home)
    # Do not replace the default demo size with a smaller test dataset.
    os.environ.pop("CHARTLANE_DEMO_ROWS", None)

    import chartlane.app
    import chartlane.data.store

    chartlane.data.store.reset()
    with TestClient(chartlane.app.app) as test_client:
        # Initialize the real datasource/store wiring before timing queries.
        warmed_up = test_client.get("/api/datasources")
        assert warmed_up.status_code == 200, warmed_up.text
        yield test_client


def _query_payload(
    workbook: Dict[str, Any],
    sheet_name: str,
    selection: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    return {
        "workbook": {
            "datasources": copy.deepcopy(workbook.get("datasources", [])),
            "calcs": copy.deepcopy(workbook.get("calcs", [])),
            "parameters": copy.deepcopy(workbook.get("parameters", [])),
        },
        "sheet": copy.deepcopy(workbook["sheets"][sheet_name]),
        "parameterValues": {},
        "selection": copy.deepcopy(selection if selection is not None else {}),
    }


def _post_query(
    client: TestClient,
    workbook: Dict[str, Any],
    sheet_name: str,
    selection: Optional[Dict[str, Any]] = None,
    enforce_performance: bool = False,
) -> Dict[str, Any]:
    payload = _query_payload(workbook, sheet_name, selection)
    label = f"{workbook.get('name', '<workbook>')} / {sheet_name}"

    started = time.perf_counter()
    response = client.post("/api/query", json=payload)
    elapsed = time.perf_counter() - started

    # A cold query can occasionally exceed the limit once. Give it exactly one
    # additional attempt before applying the performance assertion.
    if enforce_performance and elapsed >= 1.0:
        started = time.perf_counter()
        response = client.post("/api/query", json=payload)
        elapsed = time.perf_counter() - started

    assert response.status_code == 200, (
        f"{label}: expected HTTP 200, got {response.status_code}: {response.text}"
    )
    if enforce_performance:
        assert elapsed < 1.0, f"{label}: query took {elapsed:.3f}s"

    return response.json()


def _assert_query_result(result: Dict[str, Any]) -> None:
    assert isinstance(result, dict)
    required_keys = {
        "columns",
        "rows",
        "measureNames",
        "totals",
        "sql",
        "ms",
        "warnings",
    }
    assert required_keys.issubset(result.keys())

    columns = result["columns"]
    rows = result["rows"]
    assert isinstance(columns, list) and columns
    assert isinstance(rows, list) and rows

    for column in columns:
        assert isinstance(column, dict)
        assert "key" in column

    keys = [column["key"] for column in columns]
    assert all(isinstance(key, str) and key for key in keys)
    assert len(set(keys)) == len(keys)

    # Measure-values crosstabs use these pseudo-field names as column keys.
    # Ordinary columns still use sequential c0, c1, ... keys.
    measure_pseudo_keys = {":Measure Names", ":Measure Values"}
    ordinary_keys = [key for key in keys if key not in measure_pseudo_keys]
    assert ordinary_keys == [
        f"c{index}" for index in range(len(ordinary_keys))
    ]

    for row in rows:
        assert isinstance(row, list)
        assert len(row) == len(columns)

    assert isinstance(result["sql"], str)
    assert result["sql"].strip()


def _column_index(result: Dict[str, Any], field: str, agg: Optional[str] = None) -> int:
    for index, column in enumerate(result["columns"]):
        if column.get("field") == field and (
            agg is None or column.get("agg") == agg
        ):
            return index
    raise AssertionError(f"Query result has no column for {field!r}")


def _find_region_sheet() -> Tuple[Dict[str, Any], str]:
    for _, workbook in _WORKBOOKS:
        for sheet_name, sheet in workbook.get("sheets", {}).items():
            pills = (sheet.get("columns") or []) + (sheet.get("rows") or [])
            if any(
                isinstance(pill, dict) and pill.get("field") == "Region"
                for pill in pills
            ):
                return workbook, sheet_name
    raise AssertionError("No demo sheet has Region on a rows or columns shelf")


def _listed_workbook_names(entries: List[Any]) -> List[str]:
    names: List[str] = []
    for entry in entries:
        if isinstance(entry, str):
            names.append(entry)
        elif isinstance(entry, dict):
            name = entry.get("name", entry.get("id"))
            if name is not None:
                names.append(name)
    return names


@pytest.mark.parametrize("workbook_name,sheet_name,workbook", _SHEET_CASES)
def test_demo_sheet_query(
    client: TestClient,
    workbook_name: str,
    sheet_name: str,
    workbook: Dict[str, Any],
) -> None:
    assert workbook["name"] == workbook_name
    result = _post_query(
        client,
        workbook,
        sheet_name,
        selection={},
        enforce_performance=True,
    )
    _assert_query_result(result)


def test_sample_datasource_has_default_row_count(client: TestClient) -> None:
    response = client.get("/api/datasources")
    assert response.status_code == 200, response.text
    datasources = response.json()
    assert isinstance(datasources, list)

    sample = next(
        (
            datasource
            for datasource in datasources
            if datasource.get("id") == "ds_sample_sales"
        ),
        None,
    )
    assert sample is not None
    assert sample["rows"] == 50_000


def test_sample_datasource_fields(client: TestClient) -> None:
    response = client.get("/api/datasources/ds_sample_sales/fields")
    assert response.status_code == 200, response.text
    fields = {field["name"]: field for field in response.json()}

    assert fields["Region"]["role"] == "dimension"
    assert fields["Region"]["type"] == "string"
    assert fields["Sales"]["role"] == "measure"
    assert fields["Sales"]["type"] == "real"
    assert fields["Order Date"]["role"] == "dimension"
    assert fields["Order Date"]["type"] == "date"


def test_function_catalog_is_large_and_unique(client: TestClient) -> None:
    response = client.get("/api/functions")
    assert response.status_code == 200, response.text
    functions = response.json()
    assert isinstance(functions, list)
    assert len(functions) >= 120

    names = [function["name"] for function in functions]
    assert len(set(names)) == len(names)


_CALC_FORMULAS = [
    "SUM([Sales])",
    "SUM([Profit]) / SUM([Sales])",
    "SUM([Sales]) * 2",
    "SUM([Sales]) / SUM({FIXED : SUM([Sales])})",
    "RANK(SUM([Sales]))",
]


@pytest.mark.parametrize(
    "formula",
    _CALC_FORMULAS,
    ids=["sum", "ratio", "arithmetic", "lod", "table_calc"],
)
def test_calc_validate(client: TestClient, formula: str) -> None:
    response = client.post(
        "/api/calc/validate",
        json={
            "datasource": "ds_sample_sales",
            "formula": formula,
            "calcs": [],
            "parameters": [],
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result.get("ok") is True, result


@pytest.mark.parametrize("workbook_name,workbook", _WORKBOOK_CASES)
def test_demo_workbook_round_trip(
    client: TestClient,
    workbook_name: str,
    workbook: Dict[str, Any],
) -> None:
    route = "/api/workbooks/" + quote(workbook_name, safe="")

    put_response = client.put(route, json=copy.deepcopy(workbook))
    assert put_response.status_code in (200, 201, 204), put_response.text

    get_response = client.get(route)
    assert get_response.status_code == 200, get_response.text
    assert get_response.json() == workbook

    list_response = client.get("/api/workbooks")
    assert list_response.status_code == 200, list_response.text
    listed = list_response.json()
    assert isinstance(listed, list)
    assert workbook_name in _listed_workbook_names(listed)


def test_region_selection_restricts_rows(client: TestClient) -> None:
    workbook, sheet_name = _find_region_sheet()

    baseline = _post_query(client, workbook, sheet_name, selection={})
    selected = _post_query(
        client,
        workbook,
        sheet_name,
        selection={"Region": ["East"]},
    )
    _assert_query_result(baseline)
    _assert_query_result(selected)

    baseline_region_index = _column_index(baseline, "Region")
    selected_region_index = _column_index(selected, "Region")
    baseline_regions = [
        row[baseline_region_index] for row in baseline["rows"]
    ]

    assert "East" in baseline_regions
    assert any(region != "East" for region in baseline_regions)
    assert all(
        row[selected_region_index] == "East" for row in selected["rows"]
    )
    assert len(selected["rows"]) < len(baseline["rows"])


def test_uploaded_csv_can_be_queried(client: TestClient) -> None:
    csv_content = b"Region,Sales\nEast,10\nWest,20\nEast,5\n"
    upload_response = client.post(
        "/api/datasources/upload",
        files={
            "file": ("chartlane_e2e_upload.csv", csv_content, "text/csv"),
        },
    )
    assert upload_response.status_code in (200, 201), upload_response.text
    datasource = upload_response.json()
    datasource_id = datasource["id"]

    region_pill = {
        "field": "Region",
        "agg": "NONE",
        "discrete": True,
        "date": None,
        "tableCalc": None,
        "alias": None,
    }
    sales_pill = {
        "field": "Sales",
        "agg": "SUM",
        "discrete": False,
        "date": None,
        "tableCalc": None,
        "alias": None,
    }
    sheet = {
        "datasource": datasource_id,
        "columns": [sales_pill],
        "rows": [region_pill],
        "marks": {
            "type": "bar",
            "color": None,
            "size": None,
            "shape": None,
            "angle": None,
            "label": [],
            "detail": [],
            "tooltip": [],
        },
        "measureValues": [],
        "filters": [],
        "sort": [],
        "totals": {
            "grandRow": False,
            "grandColumn": False,
            "subtotals": False,
        },
        "dualAxis": False,
        "format": {},
        "title": "Uploaded Sales",
    }
    workbook = {
        "name": "Uploaded CSV e2e",
        "datasources": [
            {
                "id": datasource_id,
                "name": datasource.get("name") or datasource_id,
            }
        ],
        "calcs": [],
        "parameters": [],
        "sheets": {"Uploaded Sales": sheet},
    }

    result = _post_query(client, workbook, "Uploaded Sales", selection={})
    _assert_query_result(result)

    region_index = _column_index(result, "Region")
    sales_index = _column_index(result, "Sales", agg="SUM")
    assert len(result["rows"]) == 2

    sales_by_region = {
        row[region_index]: row[sales_index] for row in result["rows"]
    }
    assert set(sales_by_region) == {"East", "West"}
    assert sales_by_region["East"] == pytest.approx(15)
    assert sales_by_region["West"] == pytest.approx(20)
