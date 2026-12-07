# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Fixtures for the M8 job tests. Reuses the M7 db/world fixtures."""
from ..server.conftest import api, db, mkdatasource, mkproject, mkuser, mkworkbook, world  # noqa: F401


import datetime as dt

import duckdb
import pytest

from ..server.conftest import wb_content


@pytest.fixture
def jx(api, tmp_path, monkeypatch):
    """Warehouse (DuckDB file: East 100, West 250), published data source, workbook `Live` with sheets Totals and ByRegion, project Sales.
    carol (Creator) owns the subscriptions; erin (Explorer) and vic (Viewer) may read the workbook; lee has no access."""
    monkeypatch.setenv("CHARTLANE_EXTRACT_DIR", str(tmp_path / "extracts"))
    path = str(tmp_path / "wh.duckdb")
    con = duckdb.connect(path)
    con.execute("CREATE TABLE sales(id INTEGER, Region VARCHAR, Sales DOUBLE)")
    con.execute("INSERT INTO sales VALUES (1, 'East', 100.0), (2, 'West', 250.0)")
    con.close()
    api.wh = path
    api.pid = api.project("Sales")
    api.grant("projects", api.pid, ("user", api.uid["carol"], ["Read", "Write"]))
    api.ds = api.as_("admin").post("/api/server/datasources/publish", json={"name": "WH", "projectId": api.pid, "connectionType": "duckdb",
              "content": {"kind": "duckdb", "connection": {"database": path}, "table": "sales"}}).json()
    content = wb_content("Live", published=api.ds["id"])
    content["sheets"] = {
        "Totals": {"datasource": "ds1", "columns": [], "rows": [{"field": "Sales", "agg": "SUM", "discrete": False, "date": None, "tableCalc": None, "alias": None}], "marks": {"type": "text"}},
        "ByRegion": {"datasource": "ds1", "columns": [{"field": "Region", "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None}],
                     "rows": [{"field": "Sales", "agg": "SUM", "discrete": False, "date": None, "tableCalc": None, "alias": None}], "marks": {"type": "bar"}}}
    content["dashboards"] = {}
    content["order"] = ["Totals", "ByRegion"]
    api.wb = api.as_("admin").post("/api/server/workbooks/publish", json={"name": "Live", "projectId": api.pid, "content": content}).json()
    api.grant("workbooks", api.wb["id"], ("user", api.uid["carol"], ["Read", "ExportImage", "ExportData"]), ("user", api.uid["erin"], ["Read", "ExportImage"]), ("user", api.uid["vic"], ["Read", "ExportImage"]))
    api.grant("datasources", api.ds["id"], ("user", api.uid["carol"], ["Read", "Connect"]), ("user", api.uid["erin"], ["Read", "Connect"]), ("user", api.uid["vic"], ["Read"]))
    return api
