# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""/api/query runs a blended sheet: the server resolves every secondary data source of sheet.blend and hands the definitions to run_sheet."""
import duckdb
import pytest
from fastapi.testclient import TestClient
from fastapi import HTTPException

from chartlane.data.run import close_pools


def pill(field, agg="NONE", discrete=True, datasource=None):
    p = {"field": field, "agg": agg, "discrete": discrete, "date": None, "tableCalc": None, "alias": None}
    if datasource:
        p["datasource"] = datasource
    return p


@pytest.fixture
def world(tmp_path, monkeypatch):
    path = str(tmp_path / "b.duckdb")
    c = duckdb.connect(path)
    c.execute("CREATE TABLE sales(region VARCHAR, amount DOUBLE)")
    c.execute("INSERT INTO sales VALUES ('East',100),('East',50),('West',70)")
    c.execute("CREATE TABLE targets(region VARCHAR, target DOUBLE)")
    c.execute("INSERT INTO targets VALUES ('East',500),('East',100),('West',300),('South',400)")
    c.close()
    defs = {"qp": {"id": "qp", "kind": "duckdb", "connection": {"database": path}, "table": "sales"},
            "qs": {"id": "qs", "kind": "duckdb", "connection": {"database": path}, "table": "targets"}}
    asked = []

    def fake_resolve(caller, workbook, sheet):
        asked.append(sheet["datasource"])
        if sheet["datasource"] == "forbidden":
            raise HTTPException(403, "You need Connect permission on this data source")
        return defs[sheet["datasource"]]
    from chartlane.api import query, query_runner
    monkeypatch.setattr(query, "resolve_datasource", fake_resolve)
    monkeypatch.setattr(query_runner, "resolve_datasource", fake_resolve)
    from chartlane.app import app
    yield TestClient(app), asked
    close_pools()


WB = {"chartlane": "0.1", "name": "w", "datasources": [{"id": "qp", "name": "P"}, {"id": "qs", "name": "S"}], "calcs": [], "parameters": [],
      "sheets": {}, "dashboards": {}, "order": []}


def blend_sheet(secondary="qs"):
    return {"datasource": "qp", "columns": [pill("region")], "rows": [pill("amount", "SUM", False), pill("target", "SUM", False, secondary)], "marks": {"type": "bar"},
            "filters": [], "measureValues": [], "sort": [], "blend": {"primary": "qp", "secondaries": [{"datasource": secondary}]}}


def test_a_two_source_blend_runs_on_the_server(world):
    client, asked = world
    r = client.post("/api/query", json={"workbook": WB, "sheet": blend_sheet()})
    assert r.status_code == 200, r.text
    rows = {row[0]: row[1:] for row in r.json()["rows"]}
    assert rows["East"] == [150.0, 600.0] and rows["West"] == [70.0, 300.0]         # target summed per link value, left-joined to the primary
    assert "qs" in asked                                                              # the secondary was resolved through the normal permission path


def test_a_secondary_without_connect_permission_is_refused(world):
    client, asked = world
    r = client.post("/api/query", json={"workbook": WB, "sheet": blend_sheet("forbidden")})
    assert r.status_code == 403 and "Connect" in r.json()["detail"]


def test_a_sheet_without_blend_does_not_resolve_anything_extra(world):
    client, asked = world
    sheet = blend_sheet()
    sheet.pop("blend")
    sheet["rows"] = [pill("amount", "SUM", False)]
    r = client.post("/api/query", json={"workbook": WB, "sheet": sheet})
    assert r.status_code == 200 and asked == ["qp"]
