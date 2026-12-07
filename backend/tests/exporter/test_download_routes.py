# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-8: Tableau-format downloads through the server API and the REST API."""
import io
import zipfile

import pytest

from tests.importer.conftest import corpus_bytes, needs_hyper
from tests.server.conftest import api, db  # noqa: F401  (fixtures)
from tests.rest.conftest import rest  # noqa: F401
from chartlane.importer.convert import import_bytes


def publish(api, name="Orders"):
    pid = api.project("Exp")
    wb = import_bytes(corpus_bytes("mysql_orders.twb"), "m.twb")["workbook"]
    r = api.as_("admin").post("/api/server/workbooks/publish", json={"name": name, "projectId": pid, "content": wb})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"], wb


def test_download_twb_and_twbx_round_trip_through_the_importer(api):
    wid, wb = publish(api)
    r = api.as_("admin").get("/api/server/workbooks/%d/download?format=twb" % wid)
    assert r.status_code == 200 and 'filename="Orders.twb"' in r.headers["content-disposition"] and "xml" in r.headers["content-type"]
    back = import_bytes(r.content, "Orders.twb")["workbook"]
    assert list(back["sheets"]) == list(wb["sheets"]) and back["datasources"][0]["connection"]["kind"] == "mysql"
    r = api.as_("admin").get("/api/server/workbooks/%d/download?format=twbx" % wid)
    assert r.status_code == 200 and r.headers["content-disposition"].endswith('Orders.twbx"') and "zip" in r.headers["content-type"]
    assert zipfile.ZipFile(io.BytesIO(r.content)).namelist()[0].endswith(".twb")


def test_default_download_is_still_chartlane_json_and_bad_formats_are_refused(api):
    wid, _ = publish(api)
    r = api.as_("admin").get("/api/server/workbooks/%d/download" % wid)
    assert r.status_code == 200 and r.headers["content-disposition"].endswith('.chartlanewb.json"')
    assert api.as_("admin").get("/api/server/workbooks/%d/download?format=docx" % wid).status_code in (400, 422)
    ds = api.as_("admin").post("/api/server/datasources/publish", json={"name": "D", "projectId": api.project("P2"), "content": {"datasource": {"kind": "duckdb", "table": "t"}}, "connectionType": "duckdb"}).json()
    assert api.as_("admin").get("/api/server/datasources/%d/download?format=twb" % ds["id"]).status_code in (400, 422)


def test_download_needs_the_export_permission(api):
    wid, _ = publish(api)
    api.grant("workbooks", wid, ("user", api.uid["vic"], ["Read"]))
    assert api.as_("vic").get("/api/server/workbooks/%d/download?format=twb" % wid).status_code in (403, 404)


def test_rest_content_accepts_format_twbx(api, rest):
    wid, _ = publish(api)
    r = rest.as_("admin").get(rest.url("/workbooks/%d/content" % wid) + "?format=twbx")
    assert r.status_code == 200 and r.content[:2] == b"PK"
    r = rest.as_("admin").get(rest.url("/workbooks/%d/content" % wid))
    assert r.status_code == 200 and r.content[:2] != b"PK"


@needs_hyper
def test_extract_workbook_download_carries_the_extract_from_the_store(api, tmp_path, monkeypatch):
    pid = api.project("Exp2")
    r = api.as_("admin").post("/api/server/workbooks/import", files={"file": ("extract_sales.twbx", corpus_bytes("extract_sales.twbx"))},
                              data={"projectId": str(pid), "commit": "1"})
    wid = r.json()["workbook"]["id"]
    z = zipfile.ZipFile(io.BytesIO(api.as_("admin").get("/api/server/workbooks/%d/download?format=twbx" % wid).content))
    assert any(n.endswith(".hyper") for n in z.namelist())
