# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Without the Hyper API an extract workbook still imports and registers; what is missing is said, not silent."""
from tests.server.conftest import api, db  # noqa: F401
from tests.server.test_import_route import up


def test_extract_workbook_without_hyper_registers_its_source_and_reports_why(api, monkeypatch):
    from chartlane.importer import hyper
    monkeypatch.setattr(hyper, "_load_api", lambda: (_ for _ in ()).throw(hyper.HyperUnavailable("no wheel on this platform")))
    pid = api.project("Finance")
    j = up(api, "extract_sales.twbx", pid, commit=1).json()
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % j["workbook"]["id"]).json()
    entry = content["datasources"][0]
    assert isinstance(entry["published"]["id"], int)                     # linked either way
    codes = {e["code"] for e in j["report"]["entries"] if e.get("code")}
    assert "hyper_unavailable" in codes and j["report"]["status"] == "amber"
