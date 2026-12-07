# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Exports from the viewer: image, PDF, crosstab/data as Excel and CSV."""
import csv
import io

import pytest

from chartlane.jobs import render

W = "/api/server/workbooks"


@pytest.fixture
def ex(jx, monkeypatch):
    calls = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60):
        calls.append((workbook_id, view, fmt))
        return b"%PDF-fake" if fmt == "pdf" else b"\x89PNG-fake"
    monkeypatch.setattr(render, "render_view", fake)
    jx.calls = calls
    return jx


def url(ex, view, fmt):
    return "%s/%d/views/%s/export?format=%s" % (W, ex.wb["id"], view.replace(" ", "%20"), fmt)


def rows(resp):
    return list(csv.reader(io.StringIO(resp.content.decode("utf-8-sig"))))


def test_csv_of_a_sheet(ex):
    r = ex.as_("carol").get(url(ex, "ByRegion", "csv"))
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"] and "Live - ByRegion.csv" in r.headers["content-disposition"]
    data = rows(r)
    assert data[0] == ["Region", "SUM(Sales)"] or set(data[0]) == {"Region", "SUM(Sales)"}
    body = {row[data[0].index("Region")]: float(row[data[0].index("SUM(Sales)")]) for row in data[1:]}
    assert body == {"East": 100.0, "West": 250.0}


def test_xlsx_of_a_sheet(ex):
    import openpyxl
    r = ex.as_("carol").get(url(ex, "Totals", "xlsx"))
    assert r.status_code == 200 and "spreadsheetml" in r.headers["content-type"] and "Live - Totals.xlsx" in r.headers["content-disposition"]
    sheet = openpyxl.load_workbook(io.BytesIO(r.content)).active
    cells = [[c.value for c in row] for row in sheet.iter_rows()]
    assert cells[0] == ["SUM(Sales)"] and cells[1] == [350.0]
    assert sheet.title == "Totals"


def test_png_and_pdf_render_through_the_browser(ex):
    r = ex.as_("erin").get(url(ex, "ByRegion", "png"))
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content == b"\x89PNG-fake"
    r = ex.as_("erin").get(url(ex, "ByRegion", "pdf"))
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content == b"%PDF-fake"
    assert ex.calls == [(ex.wb["id"], "ByRegion", "png"), (ex.wb["id"], "ByRegion", "pdf")]


def test_permissions_per_format(ex):
    assert ex.as_("erin").get(url(ex, "ByRegion", "csv")).status_code == 403          # ExportImage yes, ExportData no
    assert ex.as_("erin").get(url(ex, "ByRegion", "xlsx")).status_code == 403
    assert ex.as_("carol").get(url(ex, "ByRegion", "png")).status_code == 200           # ExportImage granted too
    ex.grant("workbooks", ex.wb["id"], ("user", ex.uid["erin"], ["Read", "ExportData"]))
    assert ex.as_("erin").get(url(ex, "ByRegion", "csv")).status_code == 200
    assert ex.as_("erin").get(url(ex, "ByRegion", "png")).status_code == 403
    assert ex.as_("lee").get(url(ex, "ByRegion", "csv")).status_code == 404               # cannot even see it
    assert ex.anon().get(url(ex, "ByRegion", "csv")).status_code == 401


def test_validation(ex):
    assert ex.as_("carol").get(url(ex, "ByRegion", "gif")).status_code == 422
    assert ex.as_("carol").get(url(ex, "No such view", "csv")).status_code == 404
    assert ex.as_("carol").get("%s/%d/views/ByRegion/export" % (W, ex.wb["id"])).status_code == 422       # format is required


def test_render_failure_is_a_bad_gateway(ex, monkeypatch):
    def broken(*a, **k):
        raise render.RenderError("chromium is not installed")
    monkeypatch.setattr(render, "render_view", broken)
    r = ex.as_("carol").get(url(ex, "ByRegion", "png"))
    assert r.status_code == 502 and "chromium" in r.json()["detail"]


def test_query_runs_as_the_signed_in_user_and_is_logged(ex):
    ex.as_("carol").get(url(ex, "Totals", "csv"))
    log = ex.as_("ada").get("/api/server/usage-log?action=download").json()
    assert any(e["userName"] == "carol" and e["itemType"] == "workbook" and e["detail"].get("format") == "csv" for e in log)


def test_session_used_for_rendering_is_revoked(ex):
    from chartlane.server import models as m
    ex.as_("erin").get(url(ex, "ByRegion", "png"))
    with ex.factory() as db:
        live = db.query(m.AuthSession).filter(m.AuthSession.user_id == ex.uid["erin"], m.AuthSession.revoked == False).count()   # noqa: E712
    assert live == 1                                                                         # only erin's own sign-in session, not the render one
