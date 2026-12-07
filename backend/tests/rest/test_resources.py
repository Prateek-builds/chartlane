# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from tests.rest.conftest import V


def ids(body, plural, singular):
    return [x["id"] for x in body[plural][singular]]


def test_workbooks_only_readable_ones_and_paging(api, rest, source_site):
    erin = rest.as_("erin").get(rest.url("/workbooks")).json()
    assert ids(erin, "workbooks", "workbook") == [str(source_site["W1"])]
    assert erin["pagination"] == {"pageNumber": "1", "pageSize": "100", "totalAvailable": "1"}
    admin = rest.as_("admin").get(rest.url("/workbooks?pageSize=2&pageNumber=2&sort=name:asc")).json()
    assert [w["name"] for w in admin["workbooks"]["workbook"]] == ["W3"] and admin["pagination"]["totalAvailable"] == "3"
    one = rest.as_("admin").get(rest.url("/workbooks?filter=name:eq:W2")).json()
    assert [w["name"] for w in one["workbooks"]["workbook"]] == ["W2"]
    w = rest.as_("erin").get(rest.url("/workbooks/%s" % source_site["W1"])).json()["workbook"]
    assert w["name"] == "W1" and w["project"]["name"] == "Sales" and [v["name"] for v in w["views"]["view"]] == ["Sheet 1", "Sheet 2", "Overview"]
    assert w["owner"]["id"] and w["createdAt"].endswith("Z")
    assert rest.as_("erin").get(rest.url("/workbooks/%s" % source_site["W2"])).status_code == 404
    bad = rest.as_("admin").get(rest.url("/workbooks?filter=bogus:eq:x"))
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "400000"


def test_views(api, rest, source_site):
    v = rest.as_("erin").get(rest.url("/views")).json()
    assert {x["workbook"]["id"] for x in v["views"]["view"]} == {str(source_site["W1"])} and len(v["views"]["view"]) == 3
    wv = rest.as_("erin").get(rest.url("/workbooks/%s/views" % source_site["W1"])).json()
    assert len(wv["views"]["view"]) == 3
    vid = wv["views"]["view"][0]["id"]
    assert rest.as_("erin").get(rest.url("/views/%s" % vid)).json()["view"]["name"] == "Sheet 1"
    other = rest.as_("admin").get(rest.url("/workbooks/%s/views" % source_site["W2"])).json()["views"]["view"][0]["id"]
    assert rest.as_("erin").get(rest.url("/views/%s" % other)).status_code == 404


def test_datasources_and_connections(api, rest, source_site):
    d = rest.as_("erin").get(rest.url("/datasources")).json()
    assert [x["name"] for x in d["datasources"]["datasource"]] == ["DS"]
    one = rest.as_("erin").get(rest.url("/datasources/%s" % source_site["DS"])).json()["datasource"]
    assert one["project"]["name"] == "Sales" and one["isCertified"] is False
    assert "connection" in rest.as_("erin").get(rest.url("/datasources/%s/connections" % source_site["DS"])).json()["connections"]


def test_projects_visible_only(api, rest, source_site):
    hidden = api.project("Hidden")
    p = rest.as_("erin").get(rest.url("/projects")).json()
    assert [x["name"] for x in p["projects"]["project"]] == ["Sales"]
    assert rest.as_("erin").get(rest.url("/projects/%s" % hidden)).status_code == 404
    assert {x["name"] for x in rest.as_("admin").get(rest.url("/projects")).json()["projects"]["project"]} >= {"Sales", "Hidden"}


def test_users_and_groups_need_admin(api, rest, source_site):
    assert rest.as_("erin").get(rest.url("/users")).status_code == 403
    u = rest.as_("ada").get(rest.url("/users?filter=siteRole:eq:Viewer")).json()["users"]["user"]
    assert [x["name"] for x in u] == ["vic"]
    me = rest.as_("erin").get(rest.url("/users/%s" % api.uid["erin"]))
    assert me.status_code == 200 and me.json()["user"]["siteRole"] == "Explorer"
    g = rest.as_("ada").get(rest.url("/groups")).json()["groups"]["group"]
    assert {"analysts", "finance"} <= {x["name"] for x in g}
    gid = [x["id"] for x in g if x["name"] == "analysts"][0]
    members = rest.as_("ada").get(rest.url("/groups/%s/users" % gid)).json()["users"]["user"]
    assert {m["name"] for m in members} == {"erin", "vic"}


def test_permissions_shape_and_rules_apply(api, rest, source_site):
    r = rest.as_("admin").get(rest.url("/workbooks/%s/permissions" % source_site["W1"]))
    assert r.status_code == 200
    p = r.json()["permissions"]
    assert p["workbook"]["id"] == str(source_site["W1"]) and isinstance(p["granteeCapabilities"], list)
    assert rest.as_("erin").get(rest.url("/workbooks/%s/permissions" % source_site["W1"])).status_code in (403, 404)
    assert rest.as_("admin").get(rest.url("/projects/%s/permissions" % source_site["pid"])).json()["permissions"]["project"]["id"] == str(source_site["pid"])
    caps = [c for g in rest.as_("admin").get(rest.url("/workbooks/%s/permissions" % source_site["W2"])).json()["permissions"]["granteeCapabilities"]
            for c in g["capabilities"]["capability"]]
    assert {"name": "Read", "mode": "Deny"} in caps


def test_schedules_and_tasks_empty_until_m8(api, rest, source_site):
    s = rest.as_("admin").get(rest.url("/schedules")).json()
    assert sorted(x["name"] for x in s["schedules"]["schedule"]) == ["Daily (6 am)", "Hourly", "Weekday mornings", "Weekly (Monday 6 am)"]   # the seeded defaults
    assert s["pagination"]["totalAvailable"] == "4"
    assert rest.as_("admin").get(rest.url("/tasks/extractRefreshes")).json()["tasks"] == {"task": []}


def test_wrong_site_is_403(api, rest, source_site):
    assert rest.as_("admin").get("%s/sites/%s/workbooks" % (V, api.site_id + 99)).status_code == 403


def test_existing_routes_still_work(api, source_site):
    assert api.as_("erin").get("/api/server/workbooks").status_code == 200
    assert api.as_("erin").get("/api/health").status_code == 200


def test_schedules_and_tasks_come_from_the_jobs_tables(api, rest, source_site):
    from chartlane.jobs.models import Schedule, Task
    with api.factory() as db:
        s = Schedule(site_id=api.site_id, name="Nightly", frequency="daily", time_of_day="02:00", enabled=True)
        db.add(s)
        db.flush()
        db.add(Task(site_id=api.site_id, schedule_id=s.id, kind="extract_refresh", target_type="datasource", target_id=source_site["DS"], enabled=True))
        db.add(Task(site_id=api.site_id, schedule_id=s.id, kind="subscription", target_type="view", target_id=1, enabled=True))
        db.commit()
    sc = rest.as_("admin").get(rest.url("/schedules")).json()
    assert sc["pagination"]["totalAvailable"] == "5"                       # four seeded defaults + Nightly
    one = [x for x in sc["schedules"]["schedule"] if x["name"] == "Nightly"][0]
    assert one["name"] == "Nightly" and one["state"] == "Active" and one["frequency"] == "Daily" and one["id"]
    named = rest.as_("admin").get(rest.url("/schedules?filter=name:eq:Nope")).json()
    assert named["schedules"]["schedule"] == []
    tk = rest.as_("admin").get(rest.url("/tasks/extractRefreshes")).json()
    items = tk["tasks"]["task"]
    assert len(items) == 1 and items[0]["schedule"]["name"] == "Nightly" and items[0]["datasource"]["id"] == str(source_site["DS"])
    assert rest.as_("erin").get(rest.url("/tasks/extractRefreshes")).status_code == 403
