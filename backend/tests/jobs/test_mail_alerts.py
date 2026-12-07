# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SMTP mailer, failure alerts and the mail job."""
import datetime as dt
import email
import smtplib

import pytest

from chartlane.jobs import alerts, queue as q
from chartlane.jobs import mailer
from chartlane.jobs.handlers import PermanentFailure, get_handlers
from chartlane.jobs.models import JobRow, Task
from chartlane.server import models as m

NOW = dt.datetime(2026, 11, 22, 5, 16)


class FakeSMTP:
    instances = []

    def __init__(self, host=None, port=None, timeout=None, **kw):
        self.host, self.port, self.log, self.sent = host, port, [], []
        FakeSMTP.instances.append(self)

    def ehlo(self, *a): self.log.append("ehlo")
    def starttls(self, *a, **k): self.log.append("starttls")
    def login(self, u, p): self.log.append(("login", u, p))
    def send_message(self, msg, to_addrs=None, **k): self.sent.append((msg, to_addrs))
    def quit(self): self.log.append("quit")
    def close(self): self.log.append("close")
    def __enter__(self): return self
    def __exit__(self, *a): self.quit()


@pytest.fixture
def smtp(monkeypatch):
    FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSMTP)
    for k, v in {"CHARTLANE_SMTP_HOST": "mail.example.org", "CHARTLANE_SMTP_PORT": "2525", "CHARTLANE_SMTP_FROM": "chartlane@example.org",
                 "CHARTLANE_SMTP_USER": "bot", "CHARTLANE_SMTP_PASSWORD": "s3cret"}.items():
        monkeypatch.setenv(k, v)
    return FakeSMTP


def test_settings_from_env(monkeypatch, smtp):
    s = mailer.MailSettings.from_env()
    assert (s.host, s.port, s.sender, s.user, s.starttls, s.ssl) == ("mail.example.org", 2525, "chartlane@example.org", "bot", True, False)
    monkeypatch.delenv("CHARTLANE_SMTP_HOST")
    assert mailer.MailSettings.from_env().host == ""


def test_send_mail_plain_html_and_attachment(smtp):
    mailer.send_mail(["a@example.org", "b@example.org"], "Weekly sales", "See attached", html="<p>See <b>attached</b></p>",
                     attachments=[("Sales - Overview.png", b"\x89PNGDATA", "image/png")])
    s = FakeSMTP.instances[-1]
    assert (s.host, s.port) == ("mail.example.org", 2525) and "starttls" in s.log and ("login", "bot", "s3cret") in s.log
    msg, to = s.sent[0]
    assert to == ["a@example.org", "b@example.org"] and msg["From"] == "chartlane@example.org" and msg["Subject"] == "Weekly sales"
    assert msg["To"] == "a@example.org, b@example.org" and "Bcc" not in msg
    parts = list(msg.walk())
    types = [p.get_content_type() for p in parts]
    assert "text/plain" in types and "text/html" in types and "image/png" in types
    png = [p for p in parts if p.get_content_type() == "image/png"][0]
    assert png.get_filename() == "Sales - Overview.png" and png.get_payload(decode=True) == b"\x89PNGDATA"


def test_unconfigured_and_bad_input(monkeypatch, smtp):
    with pytest.raises(ValueError):
        mailer.send_mail(["a@example.org"], "Hi\nBcc: evil@example.org", "x")                 # header injection
    with pytest.raises(ValueError):
        mailer.send_mail(["not-an-address"], "Hi", "x")
    with pytest.raises(ValueError):
        mailer.send_mail([], "Hi", "x")
    monkeypatch.delenv("CHARTLANE_SMTP_HOST")
    with pytest.raises(mailer.MailNotConfigured):
        mailer.send_mail(["a@example.org"], "Hi", "x")


def test_mail_job_handler_sends_and_reports(smtp):
    h = get_handlers()["mail"]
    job = JobRow(kind="mail", payload={"to": ["x@example.org"], "subject": "S", "text": "T"})
    out = h(None, job)
    assert out["sent"] == 1 and FakeSMTP.instances[-1].sent[0][1] == ["x@example.org"]


def test_mail_job_without_smtp_fails_permanently(monkeypatch, smtp):
    monkeypatch.delenv("CHARTLANE_SMTP_HOST")
    with pytest.raises(PermanentFailure):
        get_handlers()["mail"](None, JobRow(kind="mail", payload={"to": ["x@example.org"], "subject": "S", "text": "T"}))


# ---------------------------------------------------------------- failure alerts
def failed_job(db, world, owner=None, **kw):
    t = Task(site_id=world.site.id, kind="extract_refresh", target_type="datasource", target_id=7, params={}, owner_id=owner.id if owner else None)
    db.add(t); db.flush()
    j = q.enqueue(db, "extract_refresh", {"taskId": t.id, "targetId": 7}, site_id=world.site.id, task_id=t.id, now=NOW, **kw)
    j = q.claim(db, "w", now=NOW)
    q.fail(db, j, "Connection refused by warehouse", now=NOW, retry=False)
    return j


def test_final_failure_mails_the_owner_and_site_administrators(db, world):
    j = failed_job(db, world, owner=world.carol)
    alerts.job_failed(db, j)
    mails = db.query(JobRow).filter(JobRow.kind == "mail").all()
    assert len(mails) == 1
    p = mails[0].payload
    assert set(p["to"]) == {"carol@example.org", "ada@example.org"}                     # owner + site administrator (not the server admin without email row, not others)
    assert "extract_refresh" in p["subject"] and "Connection refused" in p["text"] and str(j.id) in p["text"]
    alerts.job_failed(db, j)                                                             # idempotent per job
    assert db.query(JobRow).filter(JobRow.kind == "mail").count() == 1


def test_failure_without_recipients_enqueues_nothing(db, world):
    db.query(m.SiteUser).filter(m.SiteUser.site_id == world.site.id, m.SiteUser.site_role.like("SiteAdministrator%")).delete(synchronize_session=False)
    j = failed_job(db, world, owner=None)
    alerts.job_failed(db, j)
    assert db.query(JobRow).filter(JobRow.kind == "mail").count() == 0


def test_task_failure_counter_is_updated(db, world):
    j = failed_job(db, world, owner=world.carol)
    alerts.job_failed(db, j)
    t = db.get(Task, j.task_id)
    assert t.last_status == "failed" and t.consecutive_failures >= 1


def test_missed_deadline_alert(db, world):
    j = failed_job(db, world, owner=world.carol)
    j.deadline = NOW
    alerts.missed_deadline(db, j, finished=NOW + dt.timedelta(minutes=10))
    mail = db.query(JobRow).filter(JobRow.kind == "mail").one()
    assert "deadline" in mail.payload["subject"].lower()
