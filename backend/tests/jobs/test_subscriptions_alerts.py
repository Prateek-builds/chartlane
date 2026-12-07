# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Subscriptions (PNG/PDF by mail) and data-driven alerts. Rendering and SMTP are faked."""
import datetime as dt
import smtplib

import pytest

from chartlane.jobs import queue as q
from chartlane.jobs import render
from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow, Task
from chartlane.jobs.worker import Worker

from .test_mail_alerts import FakeSMTP

NOW = dt.datetime(2026, 11, 22, 7, 0)


@pytest.fixture
def mail(monkeypatch):
    FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    for k, v in {"CHARTLANE_SMTP_HOST": "mail.example.org", "CHARTLANE_SMTP_FROM": "chartlane@example.org"}.items():
        monkeypatch.setenv(k, v)

    def sent():
        return [(msg, to) for inst in FakeSMTP.instances for msg, to in inst.sent]
    return sent


@pytest.fixture
def shots(monkeypatch):
    calls = []

    def fake(workbook_id, view, fmt, token, base_url=None, timeout=60):
        calls.append((workbook_id, view, fmt, bool(token)))
        return b"%PDF-fake" if fmt == "pdf" else b"\x89PNG-fake"
    monkeypatch.setattr(render, "render_view", fake)
    return calls


def run_jobs(jx, n=3, now=NOW):
    w = Worker(jx.factory, worker_id="t")
    ran = 0
    for _ in range(n):
        ran += 1 if w.run_once(now=now) else 0
    return ran


def add_task(jx, kind, params, owner="carol", target="workbook", target_id=None, run_now=True):
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, kind, target, target_id or jx.wb["id"], params, owner_id=jx.uid[owner])
        if run_now:
            sch.run_task_now(db, t.id, jx.site_id, now=NOW)
        db.commit()
        return t.id


def jobs(jx, kind=None):
    with jx.factory() as db:
        qs = db.query(JobRow).filter(JobRow.kind != "purge")
        if kind:
            qs = qs.filter(JobRow.kind == kind)
        return [dict(kind=j.kind, status=j.status, result=j.result, error=j.error, payload=j.payload) for j in qs.order_by(JobRow.id)]


# ---------------------------------------------------------------- subscriptions
def test_subscription_renders_and_mails_the_owner(jx, mail, shots):
    add_task(jx, "subscription", {"view": "ByRegion", "format": "png"})
    run_jobs(jx)
    assert shots == [(jx.wb["id"], "ByRegion", "png", True)]
    (msg, to), = mail()
    assert to == ["carol@example.org"] and "Live" in msg["Subject"] and "ByRegion" in msg["Subject"]
    att = [p for p in msg.walk() if p.get_content_type() == "image/png"][0]
    assert att.get_filename() == "Live - ByRegion.png" and att.get_payload(decode=True) == b"\x89PNG-fake"
    assert [j["status"] for j in jobs(jx)] == ["succeeded", "succeeded"]                      # the subscription and the mail job
    assert jobs(jx, "subscription")[0]["result"]["sent"] == 1


def test_pdf_and_extra_recipients_only_those_who_may_see_the_workbook(jx, mail, shots):
    add_task(jx, "subscription", {"view": "Totals", "format": "pdf", "userIds": [jx.uid["erin"], jx.uid["vic"], jx.uid["lee"]], "subject": "Totals!"})
    run_jobs(jx, 4)
    (msg, to), = mail()
    assert set(to) == {"carol@example.org", "erin@example.org", "vic@example.org"}              # lee has no Read: skipped
    assert msg["Subject"] == "Totals!" and any(p.get_content_type() == "application/pdf" for p in msg.walk())
    res = jobs(jx, "subscription")[0]["result"]
    assert res["skipped"] == [jx.uid["lee"]] and shots[0][2] == "pdf"


def test_subscription_fails_permanently_when_the_owner_lost_access(jx, mail, shots):
    jx.grant("workbooks", jx.wb["id"], ("user", jx.uid["erin"], ["Read"]))                     # carol's grant is gone
    add_task(jx, "subscription", {"view": "ByRegion", "format": "png"})
    run_jobs(jx)
    j = jobs(jx, "subscription")[0]
    assert j["status"] == "failed" and "no longer" in j["error"] and shots == [] and mail() == []


def test_subscription_validates_view_and_format(jx, mail, shots):
    add_task(jx, "subscription", {"view": "No such view", "format": "png"})
    add_task(jx, "subscription", {"view": "ByRegion", "format": "gif"})
    run_jobs(jx)
    assert [j["status"] for j in jobs(jx, "subscription")] == ["failed", "failed"] and shots == []


def test_render_failure_retries(jx, mail, monkeypatch):
    def broken(*a, **k):
        raise render.RenderError("chromium crashed")
    monkeypatch.setattr(render, "render_view", broken)
    add_task(jx, "subscription", {"view": "ByRegion", "format": "png"})
    run_jobs(jx, 1)
    j = jobs(jx, "subscription")[0]
    assert j["status"] == "queued" and "chromium crashed" in j["error"]


def test_session_token_used_for_rendering_is_revoked_afterwards(jx, mail, shots):
    add_task(jx, "subscription", {"view": "ByRegion", "format": "png"})
    run_jobs(jx)
    from chartlane.server import models as m
    with jx.factory() as db:
        assert db.query(m.AuthSession).filter(m.AuthSession.user_id == jx.uid["carol"], m.AuthSession.revoked == False).count() == 0   # noqa: E712


# ---------------------------------------------------------------- data alerts
ALERT = {"sheet": "Totals", "measure": "Sales", "agg": "SUM", "op": ">", "threshold": 300, "cooldownMinutes": 60}


def test_alert_fires_when_the_threshold_is_crossed(jx, mail):
    add_task(jx, "data_alert", dict(ALERT))
    run_jobs(jx)
    r = jobs(jx, "data_alert")[0]["result"]
    assert r["value"] == 350.0 and r["breached"] is True and r["sent"] == 1
    (msg, to), = mail()
    assert to == ["carol@example.org"] and "Sales" in msg["Subject"] and "350" in msg.get_body(("plain",)).get_content()


def test_no_mail_below_the_threshold(jx, mail):
    add_task(jx, "data_alert", dict(ALERT, threshold=1000))
    run_jobs(jx)
    r = jobs(jx, "data_alert")[0]["result"]
    assert r["value"] == 350.0 and r["breached"] is False and r["sent"] == 0 and mail() == []


@pytest.mark.parametrize("op,threshold,breached", [(">", 349.9, True), (">=", 350, True), ("<", 351, True), ("<=", 349, False), ("==", 350, True), ("!=", 350, False)])
def test_operators(jx, mail, op, threshold, breached):
    add_task(jx, "data_alert", dict(ALERT, op=op, threshold=threshold))
    run_jobs(jx)
    assert jobs(jx, "data_alert")[0]["result"]["breached"] is breached


def test_cooldown_suppresses_repeats_until_it_expires_or_the_value_recovers(jx, mail):
    tid = add_task(jx, "data_alert", dict(ALERT))
    run_jobs(jx)
    assert len(mail()) == 1
    for minutes, expected in [(10, 1), (70, 2)]:
        with jx.factory() as db:
            sch.run_task_now(db, tid, jx.site_id, now=NOW + dt.timedelta(minutes=minutes)); db.commit()
        run_jobs(jx, 3, now=NOW + dt.timedelta(minutes=minutes))
        assert len(mail()) == expected, minutes
    r = [j for j in jobs(jx, "data_alert")][1]["result"]
    assert r["breached"] is True and r["sent"] == 0 and r.get("suppressed") is True


def test_alert_needs_read_on_the_workbook_and_unknown_sheet_fails(jx, mail):
    add_task(jx, "data_alert", dict(ALERT, sheet="Nope"))
    add_task(jx, "data_alert", dict(ALERT), owner="lee")
    run_jobs(jx)
    assert [j["status"] for j in jobs(jx, "data_alert")] == ["failed", "failed"] and mail() == []
