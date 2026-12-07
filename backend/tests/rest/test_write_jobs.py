# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
def mk_schedule(rest, name="Nightly", freq="Daily"):
    body = {"schedule": {"name": name, "frequency": freq, "frequencyDetails": {"start": "02:00:00", "intervals": {"interval": [{"hours": "4"}] if freq == "Hourly" else ([{"weekDay": "Monday"}] if freq == "Weekly" else ([{"monthDay": "15"}] if freq == "Monthly" else []))}}}}
    return rest.as_("admin").post(rest.url("/schedules"), json=body)


def test_schedule_lifecycle(api, rest, source_site):
    erin = rest.as_("erin")
    assert erin.post(rest.url("/schedules"), json={"schedule": {"name": "x", "frequency": "Daily"}}).status_code == 403
    r = mk_schedule(rest)
    assert r.status_code == 201, r.text
    s = r.json()["schedule"]
    assert s["name"] == "Nightly" and s["frequency"] == "Daily" and s["state"] == "Active"
    assert mk_schedule(rest).status_code == 409
    for n, f in (("H", "Hourly"), ("W", "Weekly"), ("M", "Monthly")):
        assert mk_schedule(rest, n, f).status_code == 201, (n, f)
    assert mk_schedule(rest, "bad", "Fortnightly").status_code == 400
    r = rest.as_("admin").put(rest.url("/schedules/%s" % s["id"]), json={"schedule": {"name": "Nightly2", "state": "Suspended"}})
    assert r.status_code == 200 and r.json()["schedule"]["name"] == "Nightly2" and r.json()["schedule"]["state"] == "Suspended"
    assert rest.as_("admin").delete(rest.url("/schedules/%s" % s["id"])).status_code == 204
    assert rest.as_("admin").get(rest.url("/schedules?filter=name:eq:Nightly2")).json()["pagination"]["totalAvailable"] == "0"
    assert rest.as_("admin").delete(rest.url("/schedules/%s" % s["id"])).status_code == 404


def test_extract_refresh_task_and_run_now(api, rest, source_site):
    admin = rest.as_("admin")
    sid = mk_schedule(rest).json()["schedule"]["id"]
    body = {"extractRefresh": {"type": "FullRefresh", "datasource": {"id": str(source_site["DS"])}}, "schedule": {"id": sid}}
    r = admin.post(rest.url("/tasks/extractRefreshes"), json=body)
    assert r.status_code == 200 or r.status_code == 201, r.text
    t = r.json()["task"]["extractRefresh"] if "extractRefresh" in r.json().get("task", {}) else r.json()["task"]
    tid = t["id"]
    listed = admin.get(rest.url("/tasks/extractRefreshes")).json()["tasks"]["task"]
    assert [x["id"] for x in listed] == [tid]
    run = admin.post(rest.url("/tasks/extractRefreshes/%s/runNow" % tid), json={})
    assert run.status_code == 202, run.text
    job = run.json()["job"]
    assert job["id"] and job["mode"] == "Asynchronous" and job["type"] == "RefreshExtract"
    from chartlane.jobs.models import JobRow
    with api.factory() as db:
        assert db.query(JobRow).count() >= 1
    bad = admin.post(rest.url("/tasks/extractRefreshes"), json={"extractRefresh": {"type": "FullRefresh", "workbook": {"id": str(source_site["W1"])}}, "schedule": {"id": sid}})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "400003"
    assert rest.as_("erin").post(rest.url("/tasks/extractRefreshes/%s/runNow" % tid), json={}).status_code in (403, 404)
    assert admin.delete(rest.url("/tasks/extractRefreshes/%s" % tid)).status_code == 204
    assert admin.get(rest.url("/tasks/extractRefreshes")).json()["tasks"]["task"] == []
    assert admin.post(rest.url("/tasks/extractRefreshes/%s/runNow" % tid), json={}).status_code == 404


def test_refresh_datasource_now(api, rest, source_site):
    r = rest.as_("admin").post(rest.url("/datasources/%s/refresh" % source_site["DS"]), json={})
    assert r.status_code == 202, r.text
    assert r.json()["job"]["type"] == "RefreshExtract"
    assert rest.as_("erin").post(rest.url("/datasources/%s/refresh" % source_site["DS"]), json={}).status_code in (403, 404)


def test_subscriptions(api, rest, source_site):
    admin = rest.as_("admin")
    sid = mk_schedule(rest, "Mornings").json()["schedule"]["id"]
    views = admin.get(rest.url("/workbooks/%s/views" % source_site["W1"])).json()["views"]["view"]
    vid = views[0]["id"]
    body = {"subscription": {"subject": "Daily sales", "attachImage": True, "attachPdf": False, "content": {"type": "View", "id": vid},
                             "schedule": {"id": sid}, "user": {"id": str(api.uid["erin"])}}}
    r = admin.post(rest.url("/subscriptions"), json=body)
    assert r.status_code == 201, r.text
    sub = r.json()["subscription"]
    assert sub["subject"] == "Daily sales" and sub["content"]["type"] == "View" and sub["schedule"]["id"] == sid
    lst = admin.get(rest.url("/subscriptions")).json()
    assert lst["pagination"]["totalAvailable"] == "1" and lst["subscriptions"]["subscription"][0]["id"] == sub["id"]
    badv = dict(body["subscription"], content={"type": "View", "id": "99999"})
    assert admin.post(rest.url("/subscriptions"), json={"subscription": badv}).status_code == 404
    assert admin.delete(rest.url("/subscriptions/%s" % sub["id"])).status_code == 204
    assert admin.get(rest.url("/subscriptions")).json()["pagination"]["totalAvailable"] == "0"
    assert admin.delete(rest.url("/subscriptions/%s" % sub["id"])).status_code == 404
