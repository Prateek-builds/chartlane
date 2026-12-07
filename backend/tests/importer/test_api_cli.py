# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import os

import pytest
from fastapi.testclient import TestClient

from chartlane.importer.__main__ import main
from .conftest import CORPUS


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    from chartlane.app import app
    return TestClient(app)


def post(client, name, data=None):
    data = (CORPUS / name).read_bytes() if data is None else data
    return client.post("/api/import", files={"file": (name, data)})


def test_import_endpoint_returns_workbook_and_report(client):
    r = post(client, "retail_exasol.twb")
    assert r.status_code == 200
    body = r.json()
    assert body["workbooks"][0]["name"] == "retail_exasol" and "Sales by Category" in body["workbooks"][0]["sheets"]
    assert body["report"]["status"] == "amber" and body["report"]["entries"]


def test_import_endpoint_twbx_writes_parquet_under_chartlane_home(client, tmp_path):
    r = post(client, "extract_sales.twbx")
    assert r.status_code == 200
    ds = r.json()["workbooks"][0]["datasources"][0]
    if ds["extract"]["parquet"]:
        assert os.path.exists(ds["extract"]["parquet"]) and str(tmp_path) in ds["extract"]["parquet"]


def test_import_endpoint_rejects_bad_files(client):
    assert post(client, "x.xlsx", b"PK").status_code == 400
    assert post(client, "broken.twbx", b"not a zip").status_code == 400
    assert post(client, "empty.twb", b"").status_code == 400
    assert post(client, "bad.twb", b"<workbook><datasources></workbook>").status_code == 400
    assert "detail" in post(client, "x.xlsx", b"PK").json()


def test_cli_writes_json_and_report_files(tmp_path, capsys):
    rc = main([str(CORPUS / "relationships_blend.twb"), "--out", str(tmp_path)])
    assert rc == 0
    wb = json.loads((tmp_path / "relationships_blend.chartlane.json").read_text())
    rep = json.loads((tmp_path / "relationships_blend.report.json").read_text())
    md = (tmp_path / "relationships_blend.report.md").read_text()
    assert wb["name"] == "relationships_blend" and rep["status"] == "amber"
    assert "relationships_imported" in md
    assert (tmp_path / "relationships_blend.report.html").exists()
    out = capsys.readouterr().out
    assert "amber" in out.lower()


def test_cli_bad_file_returns_2(tmp_path, capsys):
    bad = tmp_path / "bad.twbx"
    bad.write_bytes(b"nope")
    assert main([str(bad), "--out", str(tmp_path)]) == 2
    assert main([str(tmp_path / "missing.twb"), "--out", str(tmp_path)]) == 2
