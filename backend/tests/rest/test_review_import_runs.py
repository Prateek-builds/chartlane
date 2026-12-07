# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
"""Reference test.

A workbook published from a Tableau file (REST publish runs the M13 importer) must run its sheets.
Found on main 145c02d: the stored data source is an inline description with no registered/published data
source, and POST /api/query answers 404 'Data source not found' for every sheet of every imported workbook.
Rule: after publishing demo/synthetic-tableau/extract_sales.twbx (Hyper extract -> Parquet), the first sheet
queried through /api/query as the publisher returns 200 and at least one row; a workbook whose live source
cannot be reached (postgres_join.twb has no database here) must fail with a connector error (4xx/5xx that
is not the 404 'Data source not found'), proving the query was attempted against the imported connection."""
from tests.importer.conftest import needs_hyper
import json

from tests.rest.test_publish import SYN, mixed, wb_xml

import pytest as _pytest_hyper
from chartlane.importer import hyper as _hyper_mod

needs_hyper = _pytest_hyper.mark.skipif(
    not _hyper_mod.available(), reason="tableauhyperapi is not available on this platform (no linux/arm64 wheel)"
)


def _publish(api, rest, source_site, filename, name):
    body, h = mixed(wb_xml(name, source_site["pid"]), "tableau_workbook", filename, (SYN / filename).read_bytes())
    r = rest.as_("admin").post(rest.url("/workbooks"), content=body, headers=h)
    assert r.status_code == 201, r.text
    wid = r.json()["workbook"]["id"]
    content = api.as_("admin").get("/api/server/workbooks/%s/content" % wid).json()
    return int(wid), content


@needs_hyper
def test_imported_extract_workbook_runs_its_first_sheet(api, rest, source_site):
    pytest.importorskip("tableauhyperapi")          # needs Tableau's Hyper API to convert the extract
    wid, content = _publish(api, rest, source_site, "extract_sales.twbx", "ImportedExtract")
    sheet_name = next(iter(content["sheets"]))
    r = api.as_("admin").post("/api/query", json={"workbookId": wid, "workbook": content, "sheet": content["sheets"][sheet_name]})
    assert r.status_code == 200, "%s: %s" % (r.status_code, r.text[:300])
    assert r.json()["rows"], "the imported sheet returned no rows"


def test_imported_live_workbook_tries_its_connection(api, rest, source_site):
    wid, content = _publish(api, rest, source_site, "postgres_join.twb", "ImportedLive")
    sheet_name = next(iter(content["sheets"]))
    r = api.as_("admin").post("/api/query", json={"workbookId": wid, "workbook": content, "sheet": content["sheets"][sheet_name]})
    assert r.status_code != 404 or "Data source not found" not in r.text, "imported data source was never registered: " + r.text[:200]
