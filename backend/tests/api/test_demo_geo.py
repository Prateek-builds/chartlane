# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from pathlib import Path
from typing import Any, Dict, List

from fastapi.testclient import TestClient

import chartlane.app
import chartlane.data.store


def _load_workbook() -> Dict[str, Any]:
    path = (
        Path(__file__).resolve().parents[3]
        / "demo"
        / "workbooks"
        / "geo.json"
    )
    return json.loads(path.read_text(encoding="utf-8"))


def _alternate_parameter_values(
    parameters: List[Dict[str, Any]]
) -> Dict[str, Any]:
    """Choose one allowed value different from each parameter's default."""
    values: Dict[str, Any] = {}
    for parameter in parameters:
        current = parameter["value"]
        allowed = parameter.get("allowed") or {"kind": "all"}
        kind = allowed["kind"]

        if kind == "range":
            minimum = allowed["min"]
            maximum = allowed["max"]
            candidate = minimum if minimum != current else maximum
            if candidate == current:
                candidate = minimum + allowed.get("step", 1)
            assert minimum <= candidate <= maximum
            assert candidate != current
        elif kind == "list":
            choices = [entry["value"] for entry in allowed["list"]]
            assert any(choice != current for choice in choices)
            candidate = next(choice for choice in choices if choice != current)
        else:
            raise AssertionError(
                "The demo workbook must use range or list parameters so "
                "an alternate allowed value can be selected"
            )

        values[parameter["name"]] = candidate
    return values


def _assert_query(
    client: TestClient,
    workbook_subset: Dict[str, Any],
    sheet_name: str,
    sheet: Dict[str, Any],
    parameter_values: Dict[str, Any],
) -> None:
    response = client.post(
        "/api/query",
        json={
            "workbook": workbook_subset,
            "sheet": sheet,
            "parameterValues": parameter_values,
        },
    )
    assert response.status_code == 200, (
        "{} with parameters {} failed: {}".format(
            sheet_name, parameter_values, response.text
        )
    )

    result = response.json()
    columns = result["columns"]
    rows = result["rows"]
    assert columns, "{} returned no columns".format(sheet_name)
    assert rows, "{} returned no rows".format(sheet_name)
    assert all(len(row) == len(columns) for row in rows), (
        "{} returned a row whose width does not match its columns".format(
            sheet_name
        )
    )


def _assert_dashboard_references(workbook: Dict[str, Any]) -> None:
    sheet_names = set(workbook["sheets"])
    assert workbook["dashboards"]

    for dashboard_name, dashboard in workbook["dashboards"].items():
        zones = dashboard["zones"]
        zone_ids = {zone["id"] for zone in zones}
        assert len(zone_ids) == len(zones)

        for zone in zones:
            if zone.get("sheet") is not None:
                assert zone["sheet"] in sheet_names, (
                    "{} zone {} references missing sheet {}".format(
                        dashboard_name, zone["id"], zone["sheet"]
                    )
                )
            for child in zone.get("children", []):
                assert child in zone_ids

        for action in dashboard["actions"]:
            assert action["source"]
            assert action["targets"]
            for source in action["source"]:
                assert source in sheet_names, (
                    "{} action references missing source {}".format(
                        dashboard_name, source
                    )
                )
            for target in action["targets"]:
                assert target in sheet_names, (
                    "{} action references missing target {}".format(
                        dashboard_name, target
                    )
                )

        zone_types = {zone["type"] for zone in zones}
        assert {"text", "legend"} <= zone_types
        filter_fields = {
            zone["field"] for zone in zones if zone["type"] == "filter"
        }
        assert {"Region", "Segment"} <= filter_fields

        action_types = {action["type"] for action in dashboard["actions"]}
        action_events = {action["on"] for action in dashboard["actions"]}
        assert {"filter", "highlight", "url"} <= action_types
        assert {"select", "hover", "menu"} <= action_events


def test_demo_geo_workbook_queries_and_dashboard(
    monkeypatch: Any, tmp_path: Path
) -> None:
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    chartlane.data.store.reset()

    workbook = _load_workbook()
    assert workbook["name"] == "Geo and crosstab explorer"
    assert len(workbook["sheets"]) >= 6

    workbook_subset = {
        key: workbook.get(key, [])
        for key in ("datasources", "calcs", "parameters")
    }
    alternate_values = _alternate_parameter_values(workbook["parameters"])
    assert alternate_values

    with TestClient(chartlane.app.app) as client:
        for sheet_name, sheet in workbook["sheets"].items():
            _assert_query(client, workbook_subset, sheet_name, sheet, {})
            _assert_query(
                client,
                workbook_subset,
                sheet_name,
                sheet,
                alternate_values,
            )

    _assert_dashboard_references(workbook)
