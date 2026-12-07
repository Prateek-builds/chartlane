# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""An administrator's subscriptions and alerts run (M18 final-10;."""
import datetime as dt
import smtplib

import pytest
from sqlalchemy import text

from chartlane.jobs import render
from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker
from chartlane.server import models as m

from .test_mail_alerts import FakeSMTP

NOW = dt.datetime(2030, 1, 1, 8, 0)
S = "/api/server"


@pytest.fixture
def ax(jx, monkeypatch):
    monkeypatch.setattr(render, "render_view", lambda *a, **k: b"%PDF-fake")
    FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    monkeypatch.setenv("CHARTLANE_SMTP_HOST", "mail.example.org"); monkeypatch.setenv("CHARTLANE_SMTP_FROM", "chartlane@example.org")
    return jx


def add_task(ax, kind, params):
    with ax.factory() as db:
        t = sch.add_task(db, ax.site_id, kind, "workbook", ax.wb["id"], params, owner_id=ax.uid["admin"])
        sch.run_task_now(db, t.id, ax.site_id, now=NOW); db.commit()


def run(ax, n=4):
    w = Worker(ax.factory, worker_id="t")
    for _ in range(n):
        w.run_once(now=NOW)


def statuses(ax):
    with ax.factory() as db:
        return {j.kind: (j.status, j.error) for j in db.query(JobRow).filter(JobRow.kind.in_(["subscription", "data_alert", "mail"]))}


def sent(ax):
    return [(m_, to) for inst in FakeSMTP.instances for m_, to in inst.sent]


def test_admin_subscription_and_alert_succeed_on_a_fresh_install(ax):
    add_task(ax, "subscription", {"view": "ByRegion", "format": "pdf"})
    add_task(ax, "data_alert", {"sheet": "Totals", "measure": "Sales", "agg": "SUM", "op": ">", "threshold": 300})
    run(ax, 8)
    st = statuses(ax)
    assert st["subscription"][0] == "succeeded", st
    assert st["data_alert"][0] == "succeeded", st
    assert st["mail"][0] == "succeeded"
    assert len(sent(ax)) == 2 and all(to == ["admin@example.org"] or to == ["admin@localhost"] or len(to) == 1 for _, to in sent(ax))


def test_admin_without_a_membership_row_still_works(ax):
    """Installs created before the fix have no site_users row for the administrator."""
    with ax.factory() as db:
        db.query(m.SiteUser).filter(m.SiteUser.user_id == ax.uid["admin"]).delete(); db.commit()
    add_task(ax, "subscription", {"view": "ByRegion", "format": "pdf"})
    add_task(ax, "data_alert", {"sheet": "Totals", "measure": "Sales", "agg": "SUM", "op": ">", "threshold": 300})
    run(ax, 8)
    st = statuses(ax)
    assert st["subscription"][0] == "succeeded" and st["data_alert"][0] == "succeeded", st


def test_data_migration_adds_the_missing_rows(tmp_path):
    from pathlib import Path
    from alembic import command
    from alembic.config import Config
    from chartlane.server.db import make_engine
    backend = Path(__file__).resolve().parents[2]
    url = "sqlite:///%s" % (tmp_path / "mig.db")
    cfg = Config(str(backend / "alembic.ini")); cfg.set_main_option("script_location", str(backend / "migrations")); cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "0007")
    eng = make_engine(url)
    with eng.begin() as c:
        c.execute(text("INSERT INTO sites (id, name, content_url, state, created_at, settings) VALUES (1, 'Default', 'default', 'Active', CURRENT_TIMESTAMP, '{}'), (2, 'Other', 'other', 'Active', CURRENT_TIMESTAMP, '{}')"))
        c.execute(text("INSERT INTO users (id, username, domain, display_name, auth_source, server_admin, active, failed_logins, created_at) VALUES "
                       "(1, 'admin', 'local', 'Administrator', 'local', 1, 1, 0, CURRENT_TIMESTAMP), (2, 'ann', 'local', 'Ann', 'local', 0, 1, 0, CURRENT_TIMESTAMP)"))
        c.execute(text("INSERT INTO site_users (site_id, user_id, site_role, created_at) VALUES (1, 2, 'Viewer', CURRENT_TIMESTAMP)"))
    command.upgrade(cfg, "head")
    command.upgrade(cfg, "head")                                                            # idempotent
    with eng.connect() as c:
        rows = c.execute(text("SELECT site_id, user_id, site_role FROM site_users ORDER BY site_id, user_id")).fetchall()
    assert [tuple(r) for r in rows] == [(1, 1, "ServerAdministrator"), (1, 2, "Viewer"), (2, 1, "ServerAdministrator")]
    command.downgrade(cfg, "base")                                                           # downgrades keep working
