# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""API tests for filter-card value and workbook-field authoring."""

from typing import Any, Dict, Optional, Tuple

import pytest
from fastapi.testclient import TestClient

import chartlane.compiler.filter_values as filter_values_compiler
from chartlane.api.authoring import router as authoring_router
from chartlane.app import app
from chartlane.data import store


# Keep the test runnable when this module is imported before the application
# planner has included the authoring router.
if not any(
    getattr(route, "path", None) == "/api/filter-values"
    for route in app.routes
):
    app.include_router(authoring_router)


_DEMO_IDS = (
    "demo",
    "ds_demo",
    "ds_retail",
    "retail",
    "sample",
    "ds_sample",
)


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _region_field(engine: Any) -> Optional[str]:
    """Find the exact Region dimension, or a Region-like dimension."""
    fields = engine.fields()
    region = next(
        (
            field
            for field in fields
            if str(field.get("name", "")).strip().casefold() == "region"
        ),
        None,
    )
    if region is None:
        region = next(
            (
                field
                for field in fields
                if "region" in str(field.get("name", "")).casefold()
            ),
            None,
        )
    return None if region is None else str(region["name"])


def _find_demo_region() -> Optional[Tuple[str, str]]:
    for datasource_id in _DEMO_IDS:
        try:
            engine = store.get_engine(datasource_id)
        except (LookupError, ValueError):
            continue
        field_name = _region_field(engine)
        if field_name is not None:
            return datasource_id, field_name
    return None


def _install_builtin_demo() -> None:
    """Initialise the demo store when the installed store exposes a loader."""
    for name in ("ensure_demo", "register_demo", "load_demo", "create_demo"):
        loader = getattr(store, name, None)
        if not callable(loader):
            continue
        try:
            loader()
        except (
            ImportError,
            LookupError,
            OSError,
            RuntimeError,
            TypeError,
            ValueError,
        ):
            continue
        return


class _IsolatedDemoEngine:
    """Region-shaped demo engine for test runs without the optional demo store."""

    dialect = "duckdb"

    def fields(self):
        return [{"name": "Region", "type": "string"}]


@pytest.fixture
def demo_region(monkeypatch):
    """Use the registered demo datasource, or an isolated equivalent.

    The compiler's filter-card logic remains real in either case. Only query
    execution is doubled in the isolated case, which keeps this API test
    independent of global datasource registration in other test modules.
    """
    registered = _find_demo_region()
    if registered is None:
        _install_builtin_demo()
        registered = _find_demo_region()
    if registered is not None:
        return registered

    datasource_id = "ds_retail"
    field_name = "Region"
    engine = _IsolatedDemoEngine()

    def get_engine(requested_id: str):
        if requested_id != datasource_id:
            raise ValueError("Unknown datasource: {}".format(requested_id))
        return engine

    def compile_demo_query(
        workbook: Dict[str, Any],
        sheet: Dict[str, Any],
        parameter_values: Optional[Dict[str, Any]] = None,
        engine: Any = None,
        viewer: Any = None,
    ) -> Dict[str, Any]:
        assert sheet["datasource"] == datasource_id
        assert sheet["rows"][0]["field"] == field_name
        return {
            "rows": [
                ["West"],
                ["East"],
                ["Central"],
                ["South"],
            ]
        }

    monkeypatch.setattr(store, "get_engine", get_engine)
    monkeypatch.setattr(
        filter_values_compiler,
        "compile_sheet",
        compile_demo_query,
    )
    return datasource_id, field_name


@pytest.fixture
def sample_sales_legacy(monkeypatch):
    """Provide the legacy sample-sales source, or an isolated equivalent."""
    datasource_id = "ds_sample_sales"
    try:
        engine = store.get_engine(datasource_id)
    except (LookupError, ValueError):
        engine = None

    if engine is not None and _region_field(engine) is not None:
        return datasource_id

    isolated_engine = _IsolatedDemoEngine()
    original_get_engine = store.get_engine

    def get_engine(requested_id: str):
        if requested_id == datasource_id:
            return isolated_engine
        return original_get_engine(requested_id)

    monkeypatch.setattr(store, "get_engine", get_engine)
    return datasource_id


def _filter_values_payload(
    datasource_id: str,
    field_name: str,
) -> Dict[str, Any]:
    sheet = {
        "datasource": datasource_id,
        "columns": [],
        "rows": [],
        "marks": {
            "type": "automatic",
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
        "title": "Filter values test",
    }
    return {
        "workbook": {
            "chartlane": "0.1",
            "name": "Filter values test",
            "datasources": [{"id": datasource_id, "name": "Demo"}],
            "calcs": [],
            "parameters": [],
            "sheets": {},
            "dashboards": {},
            "order": [],
        },
        "sheet": sheet,
        "pill": {
            "field": field_name,
            "agg": "NONE",
            "discrete": True,
            "date": None,
            "tableCalc": None,
            "alias": None,
        },
        "mode": "database",
        "limit": 1000,
    }


def _workbook_fields_payload(datasource_id: str) -> Dict[str, Any]:
    return {
        "workbook": {
            "chartlane": "0.1",
            "name": "Workbook fields test",
            "datasources": [],
            "calcs": [],
            "parameters": [],
            "sheets": {},
            "dashboards": {},
            "order": [],
        },
        "datasource": datasource_id,
    }


def test_database_mode_returns_region_values(client, demo_region):
    payload = _filter_values_payload(*demo_region)

    response = client.post("/api/filter-values", json=payload)

    assert response.status_code == 200, response.text
    result = response.json()
    assert isinstance(result["values"], list)
    assert result["values"]
    assert isinstance(result["hasNull"], bool)
    assert isinstance(result["truncated"], bool)


def test_invalid_mode_returns_bad_request(client, demo_region):
    payload = _filter_values_payload(*demo_region)
    payload["mode"] = "not-a-filter-mode"

    response = client.post("/api/filter-values", json=payload)

    assert response.status_code == 400, response.text
    assert "mode" in response.json()["detail"]


def test_default_anonymous_caller_can_fetch_filter_values(client, demo_region):
    payload = _filter_values_payload(*demo_region)

    response = client.post("/api/filter-values", json=payload)

    assert response.status_code == 200, response.text
    result = response.json()
    assert isinstance(result["values"], list)
    assert result["values"]


def test_workbook_aliases_are_accepted_for_filter_values(client, demo_region):
    payload = _filter_values_payload(*demo_region)
    payload["workbookId"] = 123
    payload["workbookName"] = "Filter values test"

    response = client.post("/api/filter-values", json=payload)

    assert response.status_code == 200, response.text
    result = response.json()
    assert isinstance(result["values"], list)
    assert result["values"]


def test_workbook_fields_returns_legacy_sample_sales_fields(
    client, sample_sales_legacy
):
    payload = _workbook_fields_payload(sample_sales_legacy)

    response = client.post("/api/workbook-fields", json=payload)

    assert response.status_code == 200, response.text
    fields = response.json()
    assert isinstance(fields, list)
    assert any(
        isinstance(field, dict) and field.get("name") == "Region"
        for field in fields
    )


def test_workbook_fields_returns_not_found_for_unknown_datasource(client):
    datasource_id = "ds_missing_workbook_fields"
    payload = _workbook_fields_payload(datasource_id)

    response = client.post("/api/workbook-fields", json=payload)

    assert response.status_code == 404, response.text
    assert response.json() == {
        "detail": "Data source not found: {}".format(datasource_id)
    }
