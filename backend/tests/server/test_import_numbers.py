# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 rem-m13-n7: import -> save -> run gives exactly the numbers that are in the source extract (known values of the synthetic Hyper
file: East 100, North 75.25, West 250.5). Same-as-Tableau on real data stays a work-side check (parity.py)."""
from tests.importer.conftest import needs_hyper
from tests.server.conftest import api, db  # noqa: F401
from tests.server.test_import_route import up


@needs_hyper
def test_imported_extract_sheets_return_the_source_numbers(api):
    pid = api.project("Finance")
    wb = up(api, "extract_sales.twbx", pid, commit=1).json()["workbook"]
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % wb["id"]).json()
    r = api.as_("admin").post("/api/query", json={"workbookId": wb["id"], "workbook": content, "sheet": content["sheets"]["Sales by Region"]})
    assert r.status_code == 200, r.text
    cols = [c["field"] for c in r.json()["columns"]]
    rows = {row[cols.index("Region")]: row[cols.index("Sales")] for row in r.json()["rows"]}
    assert rows == {"East": 100.0, "North": 75.25, "West": 250.5}
    total = dict(content["sheets"]["Sales by Region"], rows=[], columns=[content["sheets"]["Sales by Region"]["columns"][0]])
    t = api.as_("admin").post("/api/query", json={"workbookId": wb["id"], "workbook": content, "sheet": total})
    assert t.status_code == 200 and t.json()["rows"][0][0] == 425.75
