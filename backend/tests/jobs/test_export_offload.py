# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Exports rendered by the worker when the API host cannot render (M18 blocker b;. The worker is simulated by a thread."""
import datetime as dt
import threading
import time

import pytest

from chartlane.jobs import maintenance, render
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker

S = "/api/server"


@pytest.fixture
def ox(jx, monkeypatch):
    """The API thread has no Chromium (RenderUnavailable); the thread named worker-sim does."""
    calls = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60, scale=1.0):
        if threading.current_thread().name != "worker-sim":
            raise render.RenderUnavailable("node is not installed on this host")
        calls.append((workbook_id, view, fmt))
        if getattr(jx, "render_error", None):
            raise render.RenderError(jx.render_error)
        return b"%PDF-from-worker" if fmt == "pdf" else b"\x89PNG-from-worker"
    monkeypatch.setattr(render, "render_view", fake)
    monkeypatch.setenv("CHARTLANE_EXPORT_WAIT_SECONDS", "20")
    jx.calls = calls
    jx.stop = threading.Event()

    def loop():
        w = Worker(jx.factory, worker_id="sim")
        while not jx.stop.is_set():
            if not w.run_once(now=dt.datetime.utcnow() + dt.timedelta(seconds=1)):
                time.sleep(0.05)
    jx.start_worker = lambda: (threading.Thread(target=loop, name="worker-sim", daemon=True).start())
    yield jx
    jx.stop.set()


def url(ox, fmt="pdf", view="ByRegion"):
    return "%s/workbooks/%d/views/%s/export?format=%s" % (S, ox.wb["id"], view, fmt)


def test_the_api_waits_for_the_worker_and_returns_the_pdf(ox):
    ox.start_worker()
    r = ox.as_("erin").get(url(ox, "pdf"))
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content == b"%PDF-from-worker"
    assert "Live - ByRegion.pdf" in r.headers["content-disposition"]
    assert ox.calls == [(ox.wb["id"], "ByRegion", "pdf")]
    with ox.factory() as db:
        j = db.query(JobRow).filter(JobRow.kind == "export").one()
        assert j.status == "succeeded" and j.payload["format"] == "pdf" and "content" not in str(j.result)        # the bytes live in export_results, not in the job row


def test_permissions_are_checked_before_anything_is_queued(ox):
    ox.grant("workbooks", ox.wb["id"], ("user", ox.uid["erin"], ["Read"]))
    assert ox.as_("erin").get(url(ox, "pdf")).status_code == 403                    # needs ExportImage
    assert ox.as_("lee").get(url(ox, "pdf")).status_code == 404
    assert ox.as_("carol").get(url(ox, "gif")).status_code == 422
    with ox.factory() as db:
        assert db.query(JobRow).filter(JobRow.kind == "export").count() == 0


def test_without_a_worker_the_request_returns_202_and_the_result_can_be_fetched_later(ox, monkeypatch):
    monkeypatch.setenv("CHARTLANE_EXPORT_WAIT_SECONDS", "1")
    r = ox.as_("erin").get(url(ox, "png"))
    assert r.status_code == 202, r.text
    d = r.json()
    assert d["status"] == "queued" and d["jobId"] and d["statusUrl"].endswith("/exports/%d" % d["jobId"]) and d["downloadUrl"].endswith("/exports/%d/download" % d["jobId"])
    assert ox.as_("erin").get(d["downloadUrl"]).status_code == 409                    # not ready yet
    ox.start_worker()
    for _ in range(100):
        st = ox.as_("erin").get(d["statusUrl"]).json()
        if st["status"] == "succeeded":
            break
        time.sleep(0.1)
    assert st["status"] == "succeeded" and st["filename"] == "Live - ByRegion.png"
    got = ox.as_("erin").get(d["downloadUrl"])
    assert got.status_code == 200 and got.headers["content-type"] == "image/png" and got.content == b"\x89PNG-from-worker"
    assert ox.as_("vic").get(d["statusUrl"]).status_code == 404 and ox.as_("vic").get(d["downloadUrl"]).status_code == 404   # somebody else's export
    assert ox.as_("ada").get(d["downloadUrl"]).status_code == 200                      # site administrators may fetch it
    assert ox.anon().get(d["downloadUrl"]).status_code == 401


def test_a_render_failure_on_the_worker_comes_back_as_a_bad_gateway(ox):
    ox.render_error = "chromium crashed"
    ox.start_worker()
    r = ox.as_("erin").get(url(ox, "pdf"))
    assert r.status_code == 502 and "chromium crashed" in r.json()["detail"]
    with ox.factory() as db:
        j = db.query(JobRow).filter(JobRow.kind == "export").one()
        assert j.status == "failed" and j.attempts == 1                                  # no retries: the viewer is waiting


def test_data_formats_and_local_rendering_do_not_use_the_worker(ox, monkeypatch):
    ox.grant("workbooks", ox.wb["id"], ("user", ox.uid["carol"], ["Read", "ExportImage", "ExportData"]))
    assert ox.as_("carol").get(url(ox, "csv")).status_code == 200                       # no browser needed
    with ox.factory() as db:
        assert db.query(JobRow).filter(JobRow.kind == "export").count() == 0
    monkeypatch.setattr(render, "render_view", lambda *a, **k: b"%PDF-local")           # an API host that CAN render keeps doing it inline
    r = ox.as_("carol").get(url(ox, "pdf"))
    assert r.status_code == 200 and r.content == b"%PDF-local"
    with ox.factory() as db:
        assert db.query(JobRow).filter(JobRow.kind == "export").count() == 0


def test_stored_results_are_purged_after_an_hour(ox):
    ox.start_worker()
    ox.as_("erin").get(url(ox, "pdf"))
    from chartlane.jobs.models import ExportResult
    with ox.factory() as db:
        assert db.query(ExportResult).count() == 1
        out = maintenance.purge_old(db, dt.datetime.utcnow() + dt.timedelta(hours=2), retention_days=30)
        db.commit()
        assert db.query(ExportResult).count() == 0 and out.get("exports", 0) == 1
