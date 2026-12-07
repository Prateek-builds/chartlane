# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Thumbnails show the dashboard when a workbook has one, and a backfill creates them for workbooks published before the switch."""
import datetime as dt

import pytest

from chartlane.jobs import render, thumbnails
from chartlane.jobs.models import JobRow, Thumbnail
from chartlane.jobs.worker import Worker

NOW = dt.datetime(2030, 1, 1, 8, 0)
S = "/api/server"
BOARD = {"size": {"mode": "fixed", "w": 1200, "h": 800}, "zones": [{"id": "root", "type": "container", "direction": "vertical", "children": ["z1"]}, {"id": "z1", "type": "sheet", "sheet": "Totals"}]}


@pytest.fixture
def tj(jx, monkeypatch):
    calls = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60, scale=1.0):
        calls.append((workbook_id, view))
        return b"\x89PNG-%d" % len(calls)
    monkeypatch.setattr(render, "render_view", fake)
    jx.calls = calls
    return jx


def publish(tj, name, with_dashboard):
    content = tj.as_("admin").get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()
    content["name"] = name
    content["dashboards"] = {"Board": BOARD} if with_dashboard else {}
    content["order"] = ["Totals", "ByRegion"] + (["Board"] if with_dashboard else [])
    r = tj.as_("admin").post("%s/workbooks/publish" % S, json={"name": name, "projectId": tj.pid, "content": content})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def run(tj, n=6):
    w = Worker(tj.factory, worker_id="t")
    return sum(1 for _ in range(n) if w.run_once(now=NOW))


def test_the_thumbnail_shows_the_dashboard_when_there_is_one(tj, monkeypatch):
    monkeypatch.setenv("CHARTLANE_THUMBNAILS", "1")
    with_board = publish(tj, "With board", True)
    sheets_only = publish(tj, "Sheets only", False)
    run(tj)
    seen = dict(tj.calls)
    assert seen[with_board] == "Board"          # sheets come first in the order, the dashboard still wins
    assert seen[sheets_only] == "Totals"        # no dashboard: the first sheet


def test_backfill_enqueues_only_what_is_missing(tj, monkeypatch):
    monkeypatch.delenv("CHARTLANE_THUMBNAILS", raising=False)
    a, b = publish(tj, "A", True), publish(tj, "B", False)
    with tj.factory() as db:
        assert db.query(JobRow).filter(JobRow.kind == "thumbnail").count() == 0
        n = thumbnails.enqueue_missing(db)
        db.commit()
        assert n == 3                                              # A, B and the fixture's workbook Live
        assert thumbnails.enqueue_missing(db) == 0                 # the jobs are already queued
        db.commit()
    run(tj)
    with tj.factory() as db:
        assert db.query(Thumbnail).count() == 3
        assert thumbnails.enqueue_missing(db) == 0                 # every current revision has its picture
        assert thumbnails.enqueue_missing(db, force=True) == 3     # force redoes all
        db.commit()
    run(tj)
    assert len(tj.calls) == 6


def test_backfill_notices_a_new_revision_and_can_be_limited_to_a_site(tj, monkeypatch):
    monkeypatch.delenv("CHARTLANE_THUMBNAILS", raising=False)
    with tj.factory() as db:
        thumbnails.enqueue_missing(db)
        db.commit()
    run(tj)
    adm = tj.as_("admin")
    adm.put("%s/workbooks/%d/content" % (S, tj.wb["id"]), json={"content": adm.get("%s/workbooks/%d/content" % (S, tj.wb["id"])).json()})
    with tj.factory() as db:
        assert thumbnails.enqueue_missing(db, site_id=tj.site_id + 99) == 0
        assert thumbnails.enqueue_missing(db, site_id=tj.site_id) == 1
        db.commit()
    jobs = []
    with tj.factory() as db:
        jobs = [j.payload for j in db.query(JobRow).filter(JobRow.kind == "thumbnail", JobRow.status == "queued")]
    assert jobs == [{"workbookId": tj.wb["id"], "revision": 2}]
