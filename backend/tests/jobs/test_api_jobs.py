# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Schedules, tasks, runs over HTTP."""
import datetime as dt

import pytest

from chartlane.jobs import scheduler as sch
from chartlane.jobs.worker import Worker

S = "/api/server"


def mk_schedule(api, **kw):
    body = {"name": "Daily 05:15", "frequency": "daily", "timeOfDay": "05:15", "timezone": "UTC", "deadlineUtc": "06:50"}
    body.update(kw)
    r = api.as_("ada").post(S + "/schedules", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_schedule_crud_and_validation(jx):
    s = mk_schedule(jx)
    assert s["name"] == "Daily 05:15" and s["frequency"] == "daily" and s["enabled"] is True and s["nextRunAt"] and s["deadlineUtc"] == "06:50" and s["taskCount"] == 0
    assert jx.as_("ada").post(S + "/schedules", json={"name": "Daily 05:15", "frequency": "daily"}).status_code == 409
    for bad in ({"frequency": "yearly"}, {"timezone": "Mars/Base"}, {"timeOfDay": "99:99"}, {"frequency": "weekly"}):
        assert jx.as_("ada").post(S + "/schedules", json=dict({"name": "x%d" % hash(str(bad)), "frequency": "daily"}, **bad)).status_code == 422, bad
    assert jx.as_("carol").post(S + "/schedules", json={"name": "Mine", "frequency": "daily"}).status_code == 403
    defaults = {"Hourly", "Daily (6 am)", "Weekly (Monday 6 am)", "Weekday mornings"}                  # seeded at start (default_schedules)
    listed = [x["name"] for x in jx.as_("carol").get(S + "/schedules").json()]
    assert [n for n in listed if n not in defaults] == ["Daily 05:15"] and defaults <= set(listed)      # everybody may list (to pick one)
    r = jx.as_("ada").patch("%s/schedules/%d" % (S, s["id"]), json={"enabled": False, "timeOfDay": "06:00"})
    assert r.status_code == 200 and r.json()["enabled"] is False and r.json()["timeOfDay"] == "06:00"
    w = mk_schedule(jx, name="Weekly", frequency="weekly", weekdays=[0, 3], timeOfDay="07:00", timezone="Europe/London")
    assert w["weekdays"] == [0, 3] and w["timezone"] == "Europe/London"
    assert jx.as_("ada").delete("%s/schedules/%d" % (S, w["id"])).status_code in (200, 204)


def test_cannot_delete_a_schedule_that_has_tasks(jx):
    s = mk_schedule(jx)
    t = jx.as_("ada").post(S + "/tasks", json={"kind": "extract_refresh", "targetType": "datasource", "targetId": jx.ds["id"], "scheduleId": s["id"], "params": {"mode": "full"}})
    assert t.status_code == 201
    assert jx.as_("ada").delete("%s/schedules/%d" % (S, s["id"])).status_code == 409
    assert [x for x in jx.as_("ada").get(S + "/schedules").json() if x["id"] == s["id"]][0]["taskCount"] == 1


def test_extract_task_permissions(jx):
    body = {"kind": "extract_refresh", "targetType": "datasource", "targetId": jx.ds["id"], "params": {"mode": "full"}}
    assert jx.as_("erin").post(S + "/tasks", json=body).status_code == 403              # Read+Connect only: no Write on the data source
    jx.grant("datasources", jx.ds["id"], ("user", jx.uid["carol"], ["Read", "Connect", "Write"]))
    r = jx.as_("carol").post(S + "/tasks", json=body)
    assert r.status_code == 201 and r.json()["ownerId"] == jx.uid["carol"] and r.json()["kind"] == "extract_refresh" and r.json()["enabled"] is True
    assert jx.as_("lee").post(S + "/tasks", json=body).status_code in (403, 404)
    assert jx.as_("carol").post(S + "/tasks", json=dict(body, params={"mode": "sideways"})).status_code == 422
    assert jx.as_("carol").post(S + "/tasks", json=dict(body, params={"mode": "incremental"})).status_code == 422      # needs a key
    assert jx.as_("carol").post(S + "/tasks", json=dict(body, targetId=987654)).status_code == 404


def test_subscription_and_alert_creation_rules(jx):
    sub = {"kind": "subscription", "targetType": "workbook", "targetId": jx.wb["id"], "params": {"view": "ByRegion", "format": "png"}}
    r = jx.as_("erin").post(S + "/tasks", json=sub)
    assert r.status_code == 201 and r.json()["ownerId"] == jx.uid["erin"]
    assert jx.as_("lee").post(S + "/tasks", json=sub).status_code == 404                        # cannot see the workbook
    assert jx.as_("erin").post(S + "/tasks", json=dict(sub, params={"view": "Nope", "format": "png"})).status_code == 422
    assert jx.as_("erin").post(S + "/tasks", json=dict(sub, params={"view": "ByRegion", "format": "gif"})).status_code == 422
    jx.grant("workbooks", jx.wb["id"], ("user", jx.uid["carol"], ["Read", "ExportImage", "ExportData"]), ("user", jx.uid["erin"], ["Read", "ExportImage"]), ("user", jx.uid["vic"], ["Read"]))
    assert jx.as_("vic").post(S + "/tasks", json=sub).status_code == 403                        # no ExportImage
    alert = {"kind": "data_alert", "targetType": "workbook", "targetId": jx.wb["id"], "params": {"sheet": "Totals", "measure": "Sales", "agg": "SUM", "op": ">", "threshold": 300}}
    assert jx.as_("erin").post(S + "/tasks", json=alert).status_code == 403                   # a data alert reveals values: needs ExportData
    assert jx.as_("carol").post(S + "/tasks", json=dict(alert, params=dict(alert["params"], op="~"))).status_code == 422


def test_my_tasks_and_admin_view(jx):
    s = mk_schedule(jx)
    sub = {"kind": "subscription", "targetType": "workbook", "targetId": jx.wb["id"], "scheduleId": s["id"], "params": {"view": "Totals", "format": "pdf"}}
    mine = jx.as_("carol").post(S + "/tasks", json=sub).json()
    jx.as_("erin").post(S + "/tasks", json=sub)
    assert [t["id"] for t in jx.as_("carol").get(S + "/tasks").json()] == [mine["id"]]
    assert len(jx.as_("ada").get(S + "/tasks").json()) == 2
    assert len(jx.as_("ada").get(S + "/tasks?kind=extract_refresh").json()) == 0
    t = jx.as_("carol").get(S + "/tasks").json()[0]
    assert t["scheduleName"] == "Daily 05:15" and t["targetName"] == "Live" and "lastStatus" in t and "nextRunAt" in t


def test_update_delete_and_run_now(jx):
    sub = {"kind": "subscription", "targetType": "workbook", "targetId": jx.wb["id"], "params": {"view": "Totals", "format": "png"}}
    t = jx.as_("carol").post(S + "/tasks", json=sub).json()
    assert jx.as_("erin").patch("%s/tasks/%d" % (S, t["id"]), json={"enabled": False}).status_code in (403, 404)
    r = jx.as_("carol").patch("%s/tasks/%d" % (S, t["id"]), json={"enabled": False, "params": {"view": "ByRegion", "format": "pdf"}})
    assert r.status_code == 200 and r.json()["enabled"] is False and r.json()["params"]["view"] == "ByRegion"
    run = jx.as_("carol").post("%s/tasks/%d/run" % (S, t["id"]))
    assert run.status_code in (200, 201, 202) and run.json()["status"] == "queued"
    jobs = jx.as_("carol").get(S + "/jobs").json()
    assert [j["kind"] for j in jobs] == ["subscription"] and jobs[0]["taskId"] == t["id"]
    assert jx.as_("erin").get(S + "/jobs").json() == []                                         # only your own tasks' jobs
    assert len(jx.as_("ada").get(S + "/jobs").json()) == 1
    assert jx.as_("carol").delete("%s/tasks/%d" % (S, t["id"])).status_code in (200, 204)
    assert jx.as_("carol").get(S + "/tasks").json() == []


def test_job_history_cancel_and_filters(jx):
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, "extract_refresh", "datasource", jx.ds["id"], {"mode": "full"}, owner_id=jx.uid["carol"])
        j1 = sch.run_task_now(db, t.id, jx.site_id, now=dt.datetime(2026, 11, 22, 5, 0)); db.commit(); j1id = j1.id
    Worker(jx.factory, worker_id="t").run_once(now=dt.datetime(2026, 11, 22, 5, 1))
    with jx.factory() as db:
        j2 = sch.run_task_now(db, t.id, jx.site_id, now=dt.datetime(2030, 1, 1)); db.commit(); j2id = j2.id
    ada = jx.as_("ada")
    rows = ada.get(S + "/jobs").json()
    assert {r["id"]: r["status"] for r in rows} == {j1id: "succeeded", j2id: "queued"}
    assert [r["id"] for r in ada.get(S + "/jobs?status=queued").json()] == [j2id]
    assert ada.get("%s/jobs/%d" % (S, j1id)).json()["result"]["rows"] == 2
    assert jx.as_("erin").post("%s/jobs/%d/cancel" % (S, j2id)).status_code in (403, 404)
    assert jx.as_("carol").post("%s/jobs/%d/cancel" % (S, j2id)).status_code == 200
    assert jx.as_("carol").post("%s/jobs/%d/cancel" % (S, j1id)).status_code == 409                # already finished
    assert ada.get("%s/jobs/%d" % (S, j2id)).json()["status"] == "cancelled"


def test_extract_run_history_endpoint(jx):
    with jx.factory() as db:
        t = sch.add_task(db, jx.site_id, "extract_refresh", "datasource", jx.ds["id"], {"mode": "full"}, owner_id=jx.uid["admin"])
        sch.run_task_now(db, t.id, jx.site_id, now=dt.datetime(2026, 11, 22, 5, 0)); db.commit()
    Worker(jx.factory, worker_id="t").run_once(now=dt.datetime(2026, 11, 22, 5, 1))
    runs = jx.as_("carol").get("%s/datasources/%d/extract-runs" % (S, jx.ds["id"])).json()
    assert len(runs) == 1 and runs[0]["status"] == "success" and runs[0]["rows"] == 2 and runs[0]["mode"] == "full" and "seconds" in runs[0]
    assert jx.as_("lee").get("%s/datasources/%d/extract-runs" % (S, jx.ds["id"])).status_code == 404


def test_requires_sign_in(jx):
    for path in ("/schedules", "/tasks", "/jobs"):
        assert jx.anon().get(S + path).status_code == 401


def test_refresh_datasource_now_queues_a_run_and_checks_rights_and_input(jx):
    url = "%s/datasources/%d/refresh" % (S, jx.ds["id"])
    r = jx.as_("ada").post(url, json={"mode": "full"})
    assert r.status_code == 202, r.text
    assert r.json()["kind"] == "extract_refresh" and r.json()["status"] == "queued"
    Worker(jx.factory, worker_id="t").run_once(now=dt.datetime(2030, 1, 1))
    runs = jx.as_("ada").get("%s/datasources/%d/extract-runs" % (S, jx.ds["id"])).json()
    assert runs and runs[0]["mode"] == "full" and runs[0]["status"] == "success"
    assert jx.as_("ada").post(url, json={"mode": "incremental"}).status_code == 422                 # needs a key
    assert jx.as_("ada").post(url, json={"mode": "sideways"}).status_code == 422
    assert jx.as_("vic").post(url, json={"mode": "full"}).status_code in (403, 404)                # no Write
    assert jx.as_("lee").post(url, json={"mode": "full"}).status_code == 404                       # cannot see it
    assert jx.anon().post(url, json={"mode": "full"}).status_code == 401


def test_a_server_administrator_and_the_requester_can_follow_an_ad_hoc_refresh(jx):
    url = "%s/datasources/%d/refresh" % (S, jx.ds["id"])
    job = jx.as_("admin").post(url, json={"mode": "full"}).json()            # the dev admin is a ServerAdministrator
    assert jx.as_("admin").get("%s/jobs/%d" % (S, job["id"])).json()["status"] == "queued"
    assert job["id"] in [j["id"] for j in jx.as_("admin").get(S + "/jobs").json()]
    own = jx.as_("carol")
    jx.grant("datasources", jx.ds["id"], ("user", jx.uid["carol"], ["Read", "Connect", "Write"]))
    mine = own.post(url, json={"mode": "full"})
    assert mine.status_code == 202
    assert own.get("%s/jobs/%d" % (S, mine.json()["id"])).status_code == 200                # the requester sees it
    assert jx.as_("erin").get("%s/jobs/%d" % (S, mine.json()["id"])).status_code == 404     # others do not
