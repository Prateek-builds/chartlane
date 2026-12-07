# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from pathlib import Path

from fastapi.testclient import TestClient

import chartlane.app
import chartlane.data.store


WORKBOOK_PATH = (
    Path(__file__).resolve().parents[3]
    / "demo"
    / "workbooks"
    / "kpi.json"
)


def _load_workbook():
    return json.loads(WORKBOOK_PATH.read_text(encoding="utf-8"))


def _alternate_value(parameter):
    current = parameter["value"]
    allowed = parameter["allowed"]

    if allowed["kind"] == "range":
        for candidate in (allowed["max"], allowed["min"]):
            if candidate != current:
                return candidate
    elif allowed["kind"] == "list":
        for item in allowed["list"]:
            if item["value"] != current:
                return item["value"]
    else:
        raise AssertionError(
            "Unsupported allowed-values kind: {}".format(allowed["kind"])
        )

    raise AssertionError(
        "Parameter {} has no alternative allowed value".format(parameter["name"])
    )


def test_demo_kpi_structure():
    workbook = _load_workbook()
    sheets = workbook["sheets"]
    dashboards = workbook["dashboards"]
    parameter_names = {parameter["name"] for parameter in workbook["parameters"]}

    assert workbook["chartlane"] == "0.1"
    assert workbook["name"] == "KPI scorecard"
    assert len(sheets) >= 7
    assert all(
        sheet["datasource"] == "ds_sample_sales"
        for sheet in sheets.values()
    )
    assert dashboards

    for dashboard_name, dashboard in dashboards.items():
        zones = dashboard["zones"]
        zone_ids = {zone["id"] for zone in zones}
        assert len(zone_ids) == len(zones)

        for zone in zones:
            if zone["type"] in {"sheet", "filter", "legend"}:
                assert zone.get("sheet") in sheets, (
                    dashboard_name,
                    zone["id"],
                    zone.get("sheet"),
                )
            if zone["type"] == "parameter":
                assert zone.get("field") in parameter_names
            for child in zone.get("children", []):
                assert child in zone_ids

        zone_types = {zone["type"] for zone in zones}
        assert "filter" in zone_types
        assert "parameter" in zone_types

        actions = dashboard["actions"]
        assert any(action["type"] == "filter" for action in actions)
        for action in actions:
            for source in action.get("source", []):
                assert source in sheets, (dashboard_name, source)
            for target in action.get("targets", []):
                assert target in sheets, (dashboard_name, target)


def test_demo_kpi_queries(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    chartlane.data.store.reset()
    client = TestClient(chartlane.app.app)

    workbook = _load_workbook()
    workbook_subset = {
        key: workbook[key]
        for key in ("datasources", "calcs", "parameters")
    }
    alternate_values = {
        parameter["name"]: _alternate_value(parameter)
        for parameter in workbook["parameters"]
    }

    assert set(alternate_values) == {
        parameter["name"] for parameter in workbook["parameters"]
    }
    for parameter in workbook["parameters"]:
        assert alternate_values[parameter["name"]] != parameter["value"]

    cases = [("default parameters", {})]
    for parameter in workbook["parameters"]:
        name = parameter["name"]
        cases.append(
            (
                "alternate parameter {}".format(name),
                {name: alternate_values[name]},
            )
        )
    cases.append(("all alternate parameters", alternate_values))

    for sheet_name, sheet in workbook["sheets"].items():
        for case_name, parameter_values in cases:
            response = client.post(
                "/api/query",
                json={
                    "workbook": workbook_subset,
                    "sheet": sheet,
                    "parameterValues": parameter_values,
                },
            )
            assert response.status_code == 200, (
                sheet_name,
                case_name,
                response.text,
            )

            result = response.json()
            columns = result["columns"]
            rows = result["rows"]
            assert columns, (sheet_name, case_name, "missing columns")
            assert rows, (sheet_name, case_name, "empty rows")

            for row in rows:
                assert len(row) == len(columns), (
                    sheet_name,
                    case_name,
                    len(columns),
                    row,
                )
