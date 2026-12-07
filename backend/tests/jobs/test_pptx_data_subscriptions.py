# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""PowerPoint export (S20) and CSV/Excel subscriptions (S18)."""
import base64
import datetime as dt
import io
import smtplib
import struct
import zlib

import pytest

from chartlane.jobs import render
from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker

from .test_mail_alerts import FakeSMTP

S = "/api/server"
NOW = dt.datetime(2030, 1, 1, 8, 0)


def tiny_png():
    raw = b"\x00\xff\x00\x00"                                              # one filter byte + one red RGB pixel (3 bytes) = 4 bytes
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


@pytest.fixture
def fx(jx, monkeypatch):
    calls = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60, scale=1.0):
        calls.append((view, fmt))
        return tiny_png() if fmt == "png" else b"%PDF-fake"
    monkeypatch.setattr(render, "render_view", fake)
    FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setenv("CHARTLANE_SMTP_HOST", "mail.example.org"); monkeypatch.setenv("CHARTLANE_SMTP_FROM", "chartlane@example.org")
    jx.calls = calls
    return jx


def pptx_url(fx, view="ByRegion"):
    return "%s/workbooks/%d/views/%s/export?format=pptx" % (S, fx.wb["id"], view)


def test_pptx_export_has_a_titled_slide_with_the_picture(fx):
    from pptx import Presentation
    r = fx.as_("erin").get(pptx_url(fx))
    assert r.status_code == 200 and "presentationml" in r.headers["content-type"] and "Live - ByRegion.pptx" in r.headers["content-disposition"]
    prs = Presentation(io.BytesIO(r.content))
    assert len(prs.slides) == 1
    shapes = list(prs.slides[0].shapes)
    assert any(s.shape_type == 13 for s in shapes)                                       # a picture
    assert any(getattr(s, "has_text_frame", False) and "Live" in s.text_frame.text and "ByRegion" in s.text_frame.text for s in shapes)
    assert fx.calls == [("ByRegion", "png")]


def test_pptx_permissions_and_log(fx):
    assert fx.as_("lee").get(pptx_url(fx)).status_code == 404
    fx.grant("workbooks", fx.wb["id"], ("user", fx.uid["erin"], ["Read"]), ("user", fx.uid["carol"], ["Read", "ExportImage", "ExportData"]))
    assert fx.as_("erin").get(pptx_url(fx)).status_code == 403                           # needs ExportImage
    assert fx.as_("carol").get(pptx_url(fx)).status_code == 200
    log = fx.as_("ada").get(S + "/usage-log?action=download").json()
    assert any(e["detail"].get("format") == "pptx" and e["userName"] == "carol" for e in log)


def make_task(fx, params, owner="carol"):
    with fx.factory() as db:
        t = sch.add_task(db, fx.site_id, "subscription", "workbook", fx.wb["id"], params, owner_id=fx.uid[owner])
        sch.run_task_now(db, t.id, fx.site_id, now=NOW); db.commit()


def run(fx, n=3):
    w = Worker(fx.factory, worker_id="t")
    for _ in range(n):
        w.run_once(now=NOW)


def sent(fx):
    return [(m, to) for inst in FakeSMTP.instances for m, to in inst.sent]


def test_csv_and_xlsx_subscriptions_attach_the_data(fx):
    import openpyxl
    make_task(fx, {"view": "ByRegion", "format": "csv"}); make_task(fx, {"view": "Totals", "format": "xlsx"})
    run(fx, 6)
    assert fx.calls == []                                                                 # no browser needed for data
    mails = sent(fx)
    assert len(mails) == 2
    by_name = {}
    for msg, to in mails:
        for part in msg.walk():
            if part.get_filename():
                by_name[part.get_filename()] = part.get_payload(decode=True)
    assert set(by_name) == {"Live - ByRegion.csv", "Live - Totals.xlsx"}
    text = by_name["Live - ByRegion.csv"].decode("utf-8-sig")
    assert "Region" in text and "East" in text and "100" in text
    sheet = openpyxl.load_workbook(io.BytesIO(by_name["Live - Totals.xlsx"])).active
    assert [c.value for c in list(sheet.iter_rows())[1]] == [350.0]


def test_pptx_subscription(fx):
    make_task(fx, {"view": "ByRegion", "format": "pptx"})
    run(fx, 4)
    (msg, to), = sent(fx)
    assert any(p.get_filename() == "Live - ByRegion.pptx" for p in msg.walk())


def test_data_subscription_needs_export_data(fx):
    fx.grant("workbooks", fx.wb["id"], ("user", fx.uid["carol"], ["Read", "ExportImage"]))                   # carol lost ExportData
    make_task(fx, {"view": "ByRegion", "format": "csv"})
    run(fx, 3)
    with fx.factory() as db:
        j = db.query(JobRow).filter(JobRow.kind == "subscription").one()
        assert j.status == "failed" and "no longer" in j.error.lower()


def test_task_api_accepts_the_new_formats_with_the_right_capability(fx):
    body = lambda fmt: {"kind": "subscription", "targetType": "workbook", "targetId": fx.wb["id"], "params": {"view": "ByRegion", "format": fmt}}
    jx = fx
    jx.grant("workbooks", jx.wb["id"], ("user", jx.uid["carol"], ["Read", "ExportImage", "ExportData"]), ("user", jx.uid["erin"], ["Read", "ExportImage"]))
    for fmt in ("csv", "xlsx", "pptx", "png", "pdf"):
        assert jx.as_("carol").post(S + "/tasks", json=body(fmt)).status_code == 201, fmt
    assert jx.as_("erin").post(S + "/tasks", json=body("pptx")).status_code == 201
    assert jx.as_("erin").post(S + "/tasks", json=body("csv")).status_code == 403                  # data needs ExportData
    assert jx.as_("carol").post(S + "/tasks", json=body("gif")).status_code == 422
