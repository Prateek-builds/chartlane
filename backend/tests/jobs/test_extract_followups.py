# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""M18 final-20: static extracts refuse refresh tasks, credentials_needed fails the job, structured unreachable errors."""
import datetime as dt

import pytest

from chartlane.jobs import scheduler as sch
from chartlane.jobs.models import JobRow, Task
from chartlane.jobs.worker import Worker

from ..server.conftest import wb_content

S = "/api/server"
NOW = dt.datetime(2030, 1, 1, 8, 0)


def publish_ds(jx, name, content, user="admin"):
    r = jx.as_(user).post(S + "/datasources/publish", json={"name": name, "projectId": jx.pid, "content": content, "connectionType": content.get("kind", "")})
    assert r.status_code == 201, r.text
    return r.json()


def task_body(ds_id):
    return {"kind": "extract_refresh", "targetType": "datasource", "targetId": ds_id, "params": {"mode": "full"}}


def test_refresh_tasks_are_refused_on_static_extracts(jx):
    static = publish_ds(jx, "Static", {"kind": "extract", "name": "Static", "table": "t"})
    nocon = publish_ds(jx, "NoConn", {"name": "NoConn"})
    for ds in (static, nocon):
        r = jx.as_("admin").post(S + "/tasks", json=task_body(ds["id"]))
        assert r.status_code == 422, r.text
        d = r.json()["detail"]
        assert d["code"] == "extract_no_origin" and "re-publish" in d["message"].lower()
    live = jx.ds                                                              # the fixture's live DuckDB source
    assert jx.as_("admin").post(S + "/tasks", json=task_body(live["id"])).status_code == 201


def test_credentials_needed_fails_the_job_and_alerts(jx):
    pg = publish_ds(jx, "PG", {"kind": "postgres", "connection": {"host": "db.internal", "database": "x"}, "table": "t", "extract": {"enabled": True}})
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, "extract_refresh", "datasource", pg["id"], {"mode": "full"}, owner_id=jx.uid["carol"])
        sch.run_task_now(db, t.id, jx.site_id, now=NOW); db.commit(); tid = t.id
    w = Worker(jx.factory, worker_id="t")
    for _ in range(4):
        w.run_once(now=NOW)
    with jx.factory() as db:
        j = db.query(JobRow).filter(JobRow.kind == "extract_refresh").one()
        assert j.status == "failed" and j.attempts == 1 and j.error.startswith("credentials needed")        # no retries: waiting does not help
        assert db.get(Task, tid).last_status == "credentials_needed"
        mail = db.query(JobRow).filter(JobRow.kind == "mail").one()
        assert "carol@example.org" in mail.payload["to"] and "credentials" in mail.payload["text"].lower()


def query_body(jx):
    return {"workbookId": jx.wb["id"], "workbook": {"datasources": [{"id": "ds1", "name": "WH", "published": {"id": jx.ds["id"]}}], "calcs": [], "parameters": []},
            "sheet": {"datasource": "ds1", "columns": [], "rows": [{"field": "Sales", "agg": "SUM"}], "marks": {"type": "text"}}}


@pytest.mark.parametrize("raiser", ["connector", "wrapped"])
def test_unreachable_source_gives_a_structured_error_without_host_for_viewers(jx, monkeypatch, raiser):
    import chartlane.api.query_runner as runner
    from chartlane.connectors.base import ConnectorError

    def boom(*a, **k):
        if raiser == "connector":
            raise ConnectorError('Unable to connect to the PostgreSQL server "10.1.2.3" (port 5432): connection refused')
        raise ValueError('Sheet SQL compilation failed: connection to server at "10.1.2.3", port 5432 failed: Connection refused')
    monkeypatch.setattr(runner, "run_sheet", boom)
    jx.grant("workbooks", jx.wb["id"], ("user", jx.uid["carol"], ["Read"]))
    jx.grant("datasources", jx.ds["id"], ("user", jx.uid["carol"], ["Read", "Connect"]))
    r = jx.as_("carol").post("/api/query", json=query_body(jx))
    assert r.status_code == 502, r.text
    d = r.json()["detail"]
    assert d["code"] == "datasource_unreachable" and d["datasource"] == "WH" and "administrator" in d["message"].lower()
    assert "10.1.2.3" not in r.text and "PostgreSQL" not in r.text and "technical" not in d
    ra = jx.as_("admin").post("/api/query", json=query_body(jx))
    assert ra.status_code == 502 and "10.1.2.3" in ra.json()["detail"]["technical"]             # administrators see the host and driver text


def test_ordinary_errors_keep_their_class(jx, monkeypatch):
    import chartlane.api.query_runner as runner
    monkeypatch.setattr(runner, "run_sheet", lambda *a, **k: (_ for _ in ()).throw(ValueError("Sheet SQL compilation failed: unknown field Foo")))
    r = jx.as_("admin").post("/api/query", json=query_body(jx))
    assert r.status_code == 400


def test_a_failed_mail_job_does_not_raise_another_alert(jx):
    """Without SMTP the alert mail itself fails for good: that must not start a chain of alerts about alerts."""
    from chartlane.jobs import queue as q
    with jx.factory() as db:
        q.enqueue(db, "mail", {"to": ["x@example.org"], "subject": "s", "text": "t"}, site_id=jx.site_id, now=NOW)
        db.commit()
    w = Worker(jx.factory, worker_id="t")
    for _ in range(6):
        w.run_once(now=NOW)
    with jx.factory() as db:
        assert db.query(JobRow).filter(JobRow.kind == "mail").count() == 1
