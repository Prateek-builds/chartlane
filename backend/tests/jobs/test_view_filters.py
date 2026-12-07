# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Quick filters on a published view, saved in custom views and used by subscriptions (S9, S18;."""
import base64
import datetime as dt
import json
import smtplib
import urllib.parse

import pytest

from chartlane.jobs import render
from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker

from .test_mail_alerts import FakeSMTP

S = "/api/server"
NOW = dt.datetime(2030, 1, 1, 8, 0)


def with_filter(jx):
    """Give sheet ByRegion a categorical Region filter (shown) and a range filter on Sales."""
    adm = jx.as_("admin")
    c = adm.get("%s/workbooks/%d/content" % (S, jx.wb["id"])).json()
    pill = lambda f: {"field": f, "agg": "NONE", "discrete": True, "date": None, "tableCalc": None, "alias": None}
    c["sheets"]["ByRegion"]["filters"] = [{"field": pill("Region"), "kind": "categorical", "context": False, "values": [], "exclude": False, "show": True},
                                          {"field": pill("Sales"), "kind": "range", "context": False, "min": 0, "max": 1000, "show": True}]
    assert adm.put("%s/workbooks/%d/content" % (S, jx.wb["id"]), json={"content": c}).status_code == 200


def test_filter_fields_and_values(jx):
    with_filter(jx)
    u = "%s/workbooks/%d/views/ByRegion" % (S, jx.wb["id"])
    r = jx.as_("carol").get(u + "/filters")
    assert r.status_code == 200 and r.json() == [{"field": "Region", "kind": "categorical"}]          # only categorical, shown filters
    v = jx.as_("carol").get(u + "/filter-values?field=Region")
    assert v.status_code == 200 and v.json() == {"field": "Region", "values": ["East", "West"], "truncated": False}
    assert jx.as_("carol").get(u + "/filter-values?field=Region&limit=1").json() == {"field": "Region", "values": ["East"], "truncated": True}
    assert jx.as_("carol").get(u + "/filter-values?field=Nope").status_code in (400, 422)
    assert jx.as_("carol").get(u + "/filter-values").status_code == 422
    assert jx.as_("lee").get(u + "/filters").status_code == 404 and jx.as_("lee").get(u + "/filter-values?field=Region").status_code == 404
    assert jx.as_("carol").get("%s/workbooks/%d/views/Totals/filters" % (S, jx.wb["id"])).json() == []


@pytest.fixture
def sub(jx, monkeypatch):
    seen = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60, scale=1.0, filters=None):
        seen.append(filters)
        return b"%PDF-fake"
    monkeypatch.setattr(render, "render_view", fake)
    FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setenv("CHARTLANE_SMTP_HOST", "mail.example.org"); monkeypatch.setenv("CHARTLANE_SMTP_FROM", "chartlane@example.org")
    jx.seen = seen
    return jx


def make_view(jx, user, shared=False, filters=None):
    r = jx.as_(user).post("%s/workbooks/%d/custom-views" % (S, jx.wb["id"]), json={"name": "East only", "viewName": "ByRegion", "shared": shared,
                                                                                    "state": {"filters": filters or [{"field": "Region", "values": ["East"], "exclude": False}]}})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def run_sub(jx, params, owner="carol"):
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, "subscription", "workbook", jx.wb["id"], params, owner_id=jx.uid[owner])
        sch.run_task_now(db, t.id, jx.site_id, now=NOW); db.commit()
    w = Worker(jx.factory, worker_id="t")
    for _ in range(4):
        w.run_once(now=NOW)
    with jx.factory() as db:
        j = db.query(JobRow).filter(JobRow.kind == "subscription").one()
        return j.status, j.error


def test_subscription_renders_the_custom_view_filters(sub):
    cv = make_view(sub, "carol")
    assert run_sub(sub, {"view": "ByRegion", "format": "pdf", "customViewId": cv})[0] == "succeeded"
    got = json.loads(sub.seen[-1])
    assert got == [{"field": "Region", "values": ["East"], "exclude": False}]


def test_subscription_without_a_custom_view_is_unchanged(sub):
    assert run_sub(sub, {"view": "ByRegion", "format": "pdf"})[0] == "succeeded"
    assert sub.seen[-1] in (None, "")


def test_custom_view_must_belong_to_the_workbook_and_be_visible_to_the_owner(sub):
    other = make_view(sub, "erin")                                              # private view of somebody else
    status, err = run_sub(sub, {"view": "ByRegion", "format": "pdf", "customViewId": other})
    assert status == "failed" and "custom view" in err.lower()


def test_task_api_validates_custom_view_ids(sub):
    cv = make_view(sub, "carol")
    body = lambda cid: {"kind": "subscription", "targetType": "workbook", "targetId": sub.wb["id"], "params": {"view": "ByRegion", "format": "pdf", "customViewId": cid}}
    assert sub.as_("carol").post(S + "/tasks", json=body(cv)).status_code == 201
    assert sub.as_("carol").post(S + "/tasks", json=body(987654)).status_code == 422
    other = make_view(sub, "erin")
    assert sub.as_("carol").post(S + "/tasks", json=body(other)).status_code == 422                   # not visible to carol
