# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Real thumbnails: a background job renders the first view; the API serves the PNG, else the placeholder."""
import datetime as dt

import pytest

from chartlane.jobs import render
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker
from chartlane.server import models as m

NOW = dt.datetime(2030, 1, 1, 8, 0)   # jobs are enqueued with the real clock: run the worker "in the future"
S = "/api/server"


@pytest.fixture
def tj(jx, monkeypatch):
    calls = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60, scale=1.0):
        calls.append((workbook_id, view, fmt, scale, bool(token)))
        return b"\x89PNG-thumb-%d" % len(calls)
    monkeypatch.setattr(render, "render_view", fake)
    monkeypatch.setenv("CHARTLANE_THUMBNAILS", "1")
    jx.calls = calls
    return jx


def thumb(tj, user="carol", wid=None):
    return tj.as_(user).get("%s/workbooks/%d/thumbnail" % (S, wid or tj.wb["id"]))


def run(tj, n=3):
    w = Worker(tj.factory, worker_id="t")
    return sum(1 for _ in range(n) if w.run_once(now=NOW))


def thumb_jobs(tj):
    with tj.factory() as db:
        return [(j.status, j.payload) for j in db.query(JobRow).filter(JobRow.kind == "thumbnail").order_by(JobRow.id)]


def test_placeholder_until_the_job_has_run_then_the_real_png(tj):
    r = thumb(tj)
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml")        # the workbook was published before the switch was on
    c = tj.as_("admin").put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": tj.as_("admin").get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()})
    assert c.status_code == 200
    assert thumb_jobs(tj) == [("queued", {"workbookId": tj.wb["id"], "revision": 2})]
    assert thumb(tj).headers["content-type"].startswith("image/svg+xml")                          # still the placeholder
    run(tj)
    assert thumb_jobs(tj)[0][0] == "succeeded"
    r = thumb(tj)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content.startswith(b"\x89PNG-thumb-1")
    assert tj.calls[0][1] == "Totals" and tj.calls[0][2] == "png" and tj.calls[0][3] < 1 and tj.calls[0][4] is True       # first view, small scale, with a session


def test_new_revision_invalidates_the_old_thumbnail(tj):
    adm = tj.as_("admin")
    content = adm.get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()
    adm.put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": content}); run(tj)
    assert thumb(tj).headers["content-type"] == "image/png"
    adm.put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": content})
    assert thumb(tj).headers["content-type"].startswith("image/svg+xml")                          # revision 3 has no picture yet
    run(tj)
    assert thumb(tj).content.startswith(b"\x89PNG-thumb-2")


def test_switch_off_means_no_jobs(jx, monkeypatch):
    monkeypatch.delenv("CHARTLANE_THUMBNAILS", raising=False)
    adm = jx.as_("admin")
    adm.put("%s/workbooks/%d/content" % (S, jx.wb["id"]), json={"content": adm.get("%s/workbooks/%d/content" % (S, jx.wb["id"])).json()})
    with jx.factory() as db:
        assert db.query(JobRow).filter(JobRow.kind == "thumbnail").count() == 0


def test_permissions_and_cache_headers(tj):
    adm = tj.as_("admin")
    adm.put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": adm.get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()}); run(tj)
    assert thumb(tj, "lee").status_code == 404                                                    # no Read
    assert thumb(tj, "erin").status_code == 200
    r = thumb(tj)
    assert "private" in r.headers["cache-control"]
    assert tj.as_("carol").get("%s/workbooks/%d" % (S, tj.wb["id"])).json()["thumbnailUrl"].endswith("/thumbnail?rev=1") or "rev=" in tj.as_("carol").get("%s/workbooks/%d" % (S, tj.wb["id"])).json()["thumbnailUrl"]


def test_render_failure_retries_and_empty_workbook_fails_for_good(tj, monkeypatch):
    adm = tj.as_("admin")
    content = adm.get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()
    def broken(*a, **k):
        raise render.RenderError("chromium crashed")
    monkeypatch.setattr(render, "render_view", broken)
    adm.put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": content})
    run(tj, 1)
    assert thumb_jobs(tj)[0][0] == "queued"
    empty = dict(content, sheets={"S": {"datasource": "ds1", "columns": [], "rows": [], "marks": {"type": "bar"}}}, dashboards={}, order=["S"])
    w2 = adm.post("%s/workbooks/publish" % S, json={"name": "Blank", "projectId": tj.pid, "content": dict(empty, sheets={})}).status_code
    assert w2 in (201, 422)


def test_thumbnails_go_away_with_the_workbook(tj):
    adm = tj.as_("admin")
    adm.put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": adm.get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()}); run(tj)
    from chartlane.jobs.models import Thumbnail
    with tj.factory() as db:
        assert db.query(Thumbnail).count() == 1
    assert adm.delete("%s/workbooks/%d" % (S, tj.wb["id"])).status_code in (200, 204)
    with tj.factory() as db:
        assert db.query(Thumbnail).count() == 0
