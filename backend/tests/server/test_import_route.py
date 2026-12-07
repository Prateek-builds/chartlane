# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M14c (M16 m13-r1 / r4): POST /api/server/workbooks/import previews or saves an imported Tableau file."""
from tests.importer.conftest import needs_hyper
from pathlib import Path

from tests.importer.conftest import needs_hyper

import pytest

import pytest as _pytest_hyper
from chartlane.importer import hyper as _hyper_mod

needs_hyper = _pytest_hyper.mark.skipif(
    not _hyper_mod.available(), reason="tableauhyperapi is not available on this platform (no linux/arm64 wheel)"
)

CORPUS = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"
URL = "/api/server/workbooks/import"


def up(api, fname, pid, user="admin", **form):
    data = {"projectId": str(pid)}
    data.update({k: str(v) for k, v in form.items()})
    return api.as_(user).post(URL, files={"file": (fname, (CORPUS / fname).read_bytes())}, data=data)


def names(api, path):
    items = api.as_("admin").get("/api/server/" + path + "?limit=100").json()
    return {i["name"] for i in (items["items"] if isinstance(items, dict) else items)}


def test_preview_returns_the_full_report_and_saves_nothing(api):
    pid = api.project("Imp")
    r = up(api, "mysql_orders.twb", pid)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["saved"] is False and j["workbookName"] == "mysql_orders" and j["report"]["status"] == "green" and j["report"]["entries"]
    assert names(api, "workbooks") == set() and names(api, "datasources") == set()


def test_red_files_preview_with_reasons(api):
    pid = api.project("Imp")
    j = up(api, "unsupported_features.twb", pid).json()
    assert j["report"]["status"] == "red"
    assert "connection_unsupported" in {e["code"] for e in j["report"]["entries"] if e.get("code")}
    assert names(api, "workbooks") == set()


def test_commit_saves_workbook_registers_sources_and_adds_credentials_needed(api):
    pid = api.project("Imp")
    r = up(api, "mysql_orders.twb", pid, commit=1)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["saved"] is True and j["workbook"]["name"] == "mysql_orders" and j["workbook"]["projectId"] == pid
    assert names(api, "workbooks") == {"mysql_orders"} and "mysql_orders - orders (shop)" in names(api, "datasources")
    assert j["report"]["status"] == "amber" and "credentials_needed" in {e["code"] for e in j["report"]["entries"] if e.get("code")}
    assert j["report"]["counts"]["amber"] >= 1
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % j["workbook"]["id"]).json()
    assert content["datasources"][0]["published"]["id"]


def test_custom_name_conflict_and_overwrite(api):
    pid = api.project("Imp")
    assert up(api, "mysql_orders.twb", pid, commit=1, name="Orders").json()["workbook"]["name"] == "Orders"
    assert up(api, "mysql_orders.twb", pid, commit=1, name="Orders").status_code == 409
    r = up(api, "mysql_orders.twb", pid, commit=1, name="Orders", overwrite=1)
    assert r.status_code == 200 and r.json()["workbook"]["currentRevision"] == 2


@needs_hyper
def test_imported_extract_workbook_runs_after_commit(api):
    pytest.importorskip("tableauhyperapi")          # the Hyper extract is converted with Tableau's Hyper API
    pid = api.project("Imp")
    wb = up(api, "extract_sales.twbx", pid, commit=1).json()["workbook"]
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % wb["id"]).json()
    sheet = next(iter(content["sheets"]))
    r = api.as_("admin").post("/api/query", json={"workbookId": wb["id"], "workbook": content, "sheet": content["sheets"][sheet]})
    assert r.status_code == 200 and r.json()["rows"]


def test_datasource_file_is_published_as_a_data_source(api):
    pid = api.project("Imp")
    j = up(api, "shared_source.tds", pid, commit=1).json()
    assert j["saved"] is True and j["datasource"]["name"] == "shared_source" and "workbook" not in j
    assert "shared_source" in names(api, "datasources")


def test_bad_files_and_roles(api):
    pid = api.project("Imp")
    r = api.as_("admin").post(URL, files={"file": ("x.xlsx", b"PK")}, data={"projectId": str(pid)})
    assert r.status_code in (400, 422)
    r = api.as_("admin").post(URL, files={"file": ("x.twbx", b"not a zip")}, data={"projectId": str(pid)})
    assert r.status_code in (400, 422) and r.json().get("detail")
    assert up(api, "mysql_orders.twb", pid, user="vic", commit=1).status_code in (403, 404)       # a viewer cannot publish
    assert api.anon().post(URL, files={"file": ("a.twb", b"<workbook/>")}, data={"projectId": str(pid)}).status_code in (401, 403)


@needs_hyper
def test_imported_extract_workbook_opens_with_fields_and_a_query(api):
    """M11 found: after importing extract_sales.twbx the data source entry had no `published.id`, so fields and queries answered
    'Data source not found'. The import registers the data source (with its extract) and links the workbook to it."""
    pid = api.project("Finance")
    wb = up(api, "extract_sales.twbx", pid, commit=1).json()["workbook"]
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % wb["id"]).json()
    entry = content["datasources"][0]
    assert isinstance(entry["published"]["id"], int)
    fields = api.as_("admin").post("/api/workbook-fields", json={"workbook": content, "workbookId": wb["id"], "datasource": entry["id"]})
    assert fields.status_code == 200, fields.text
    assert {"Region", "Sales"} <= {f["name"] for f in fields.json()}
    sheet = next(iter(content["sheets"]))
    q = api.as_("admin").post("/api/query", json={"workbookId": wb["id"], "workbook": content, "sheet": content["sheets"][sheet]})
    assert q.status_code == 200 and q.json()["rows"]


def _target(api, pid):
    content = {"datasource": {"kind": "duckdb", "table": "t"}, "importer": {"name": "Target", "fields": {"state_code": {}, "revenue": {}, "created_at": {}}}}
    return api.as_("admin").post("/api/server/datasources/publish", json={"name": "Target", "projectId": pid, "content": content,
                                                                           "connectionType": "duckdb"}).json()["id"]


def test_import_can_rebind_a_file_source_to_a_published_data_source(api):
    pid = api.project("Imp")
    target = _target(api, pid)
    j = up(api, "excel_source.twb", pid, commit=1, datasourceId=target).json()
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % j["workbook"]["id"]).json()
    assert content["datasources"][0]["published"]["id"] == target
    codes = {e["code"] for e in j["report"]["entries"] if e.get("code")}
    assert "datasource_rebound" in codes and "connection_unsupported" not in codes
    assert "excel_source - orders (shop)" not in names(api, "datasources")          # nothing new was registered for the rebound source


def test_field_map_renames_and_unknown_fields_are_reported(api):
    pid = api.project("Imp")
    target = _target(api, pid)
    j = up(api, "excel_source.twb", pid, datasourceId=target).json()                  # preview, no map
    unknown = [e for e in j["report"]["entries"] if e.get("code") == "unknown_field"]
    assert unknown and any("status" in e["message"] for e in unknown)
    import json
    j = up(api, "excel_source.twb", pid, commit=1, datasourceId=target, fieldMap=json.dumps({"status": "state_code", "amount": "revenue"})).json()
    assert not [e for e in j["report"]["entries"] if e.get("code") == "unknown_field"]
    content = api.as_("admin").get("/api/server/workbooks/%d/content" % j["workbook"]["id"]).json()
    sheet = next(iter(content["sheets"].values()))
    assert sheet["marks"]["color"]["field"] == "state_code" and sheet["marks"]["angle"]["field"] == "revenue"
