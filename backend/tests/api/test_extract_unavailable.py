# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""An extract data source without readable extract data answers 409 with a clear message on every data route."""
from tests.metadata.conftest import pill
from tests.server.conftest import api, db  # noqa: F401


def setup(api):
    pid = api.project("P")
    c = api.as_("admin")
    content = {"datasource": {"name": "SE", "kind": "extract", "extract": {"parquet": None}}, "importer": {"name": "SE", "connection": {"kind": "extract"}}}
    did = c.post("/api/server/datasources/publish", json={"name": "SE", "projectId": pid, "content": content, "connectionType": "extract"}).json()["id"]
    wb = {"chartlane": "0.2", "name": "WB", "datasources": [{"id": "ds_se", "name": "SE", "published": {"id": did, "name": "SE"}, "fields": [{"name": "Sales"}]}], "calcs": [], "parameters": [],
          "sheets": {"S": {"datasource": "ds_se", "columns": [pill("Sales", "SUM")], "rows": [], "marks": {"type": "text"}, "filters": [], "sort": []}}, "dashboards": {}, "order": ["S"]}
    wid = c.post("/api/server/workbooks/publish", json={"name": "WB", "projectId": pid, "content": wb}).json()["id"]
    return c, wb, wid


def test_workbook_fields_filter_values_and_query_answer_409(api):
    c, wb, wid = setup(api)
    for path, body in (
        ("/api/workbook-fields", {"workbook": wb, "datasource": "ds_se", "workbookId": wid}),
        ("/api/query", {"workbook": wb, "sheet": wb["sheets"]["S"], "workbookId": wid}),
        ("/api/filter-values", {"workbook": wb, "sheet": wb["sheets"]["S"], "pill": pill("Sales"), "workbookId": wid}),
    ):
        r = c.post(path, json=body)
        assert r.status_code == 409, (path, r.status_code, r.text[:200])
        assert "extract reader not available on this server" in r.json()["detail"].lower(), r.text
