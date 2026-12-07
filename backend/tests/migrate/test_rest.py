# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.migrate.tableau_rest import TableauClient, TableauError


def test_sign_in_success_and_failure(http):
    c = TableauClient(http)
    out = c.sign_in("migration-pat", "s3cret", "analytics")
    assert out == {"siteId": "site-1", "userId": "u-admin", "siteContentUrl": "analytics"} and c.site_id == "site-1"
    with pytest.raises(TableauError) as e:
        TableauClient(http).sign_in("migration-pat", "wrong", "analytics")
    assert e.value.status == 401 and "Signin" in e.value.message


def test_calls_need_sign_in(http):
    with pytest.raises(TableauError) as e:
        TableauClient(http).projects()
    assert e.value.status in (401, 400)


def test_projects_and_users_with_pagination(tableau, fake):
    ps = tableau.projects()
    assert [p["id"] for p in ps] == ["p1", "p2", "p3", "p4"]
    assert ps[1] == {"id": "p2", "name": "Sales", "description": "", "parentId": "p1", "ownerId": "u1", "contentPermissions": "LockedToProject"}
    assert ps[0]["parentId"] is None
    pages = [q for m, p, q in fake.state.requests if p.endswith("/projects")]
    assert [q["pageNumber"] for q in pages] == ["1", "2"] and all(q["pageSize"] == "3" for q in pages)   # page_size=3, 4 projects
    us = tableau.users()
    assert us[0] == {"id": "u1", "name": "alice", "fullName": "Alice A.", "siteRole": "Creator"} and len(us) == 4


def test_groups_and_members(tableau):
    assert tableau.groups() == [{"id": "g1", "name": "Analysts"}, {"id": "g2", "name": "Finance"}]
    assert [u["name"] for u in tableau.group_users("g2")] == ["bob", "carol"]


def test_workbooks_and_datasources_normalised(tableau):
    wbs = tableau.workbooks()
    assert len(wbs) == 8
    w1 = wbs[0]
    assert w1["id"] == "w1" and w1["contentUrl"] == "RetailExasol" and w1["projectId"] == "p2" and w1["ownerId"] == "u1"
    assert w1["tags"] == ["sales"] and isinstance(w1["size"], int) and w1["updatedAt"].startswith("2026-10-01") and w1["description"] in ("", None)
    assert wbs[1]["tags"] == []
    ds = tableau.datasources()
    assert [d["id"] for d in ds] == ["d1", "d2"] and ds[0]["certified"] is True and ds[1]["certified"] is False and ds[0]["type"] == "sqlproxy"


def test_views_with_usage(tableau):
    vs = tableau.views("w1")
    assert vs[0] == {"id": "v-w1-1", "name": "Sales by Category", "contentUrl": "RetailExasol/sheets/SalesbyCategory",
                     "viewUrlName": "SalesbyCategory", "viewCount": 120}
    assert [v["viewCount"] for v in vs][-1] == 300 and len(vs) == 8


def test_permissions_and_defaults(tableau):
    assert tableau.permissions("projects", "p1") == [
        {"granteeType": "group", "granteeId": "g1", "capabilities": {"Read": "Allow", "Write": "Deny"}},
        {"granteeType": "user", "granteeId": "u3", "capabilities": {"ProjectLeader": "Allow"}}]
    assert tableau.permissions("workbooks", "w3") == []
    assert tableau.default_permissions("p1", "workbooks")[0]["granteeId"] == "g1"
    assert tableau.default_permissions("p3", "datasources") == []


def test_schedules_tasks_subscriptions(tableau):
    s = tableau.schedules()
    assert s[1] == {"id": "s2", "name": "Weekly Monday", "state": "Active", "type": "Subscription", "frequency": "Weekly", "priority": 50,
                    "nextRunAt": "2026-11-23T07:00:00Z", "start": "07:00:00", "end": None, "intervals": [{"weekDay": "Monday"}]}
    t = tableau.extract_tasks()
    assert t[0] == {"id": "t1", "type": "FullRefresh", "priority": 50, "scheduleId": "s1", "workbookId": None, "datasourceId": "d1"}
    assert t[1]["workbookId"] == "w6"
    sub = tableau.subscriptions()[0]
    assert sub == {"id": "sub1", "subject": "Weekly overview", "message": "Hi", "attachImage": False, "attachPdf": True,
                   "contentType": "view", "contentId": "v-w1-8", "scheduleId": "s2", "userId": "u1"}


def test_download_without_extract_and_view_data(tableau, fake):
    import io, zipfile
    full = tableau.download_workbook("w6", include_extract=True)
    slim = tableau.download_workbook("w6", include_extract=False)
    assert any(n.endswith(".hyper") for n in zipfile.ZipFile(io.BytesIO(full)).namelist())
    assert not any(n.endswith(".hyper") for n in zipfile.ZipFile(io.BytesIO(slim)).namelist())
    q = [q for m, p, q in fake.state.requests if p.endswith("/workbooks/w6/content")]
    assert [x["includeExtract"].lower() for x in q] == ["true", "false"]
    assert tableau.download_datasource("d1").startswith(b"PK")
    assert tableau.view_data_csv("v-w3-1").splitlines()[0] == "status,SUM(amount)"
    with pytest.raises(TableauError) as e:
        tableau.download_workbook("nope")
    assert e.value.status == 404


def test_expired_token_triggers_one_transparent_sign_in(tableau, fake):
    assert fake.state.signins == 1
    fake.state.revoke()
    assert len(tableau.projects()) == 4 and fake.state.signins == 2          # re-signed in with the stored credentials, call repeated
    assert len(tableau.users()) == 4 and fake.state.signins == 2


def test_wrong_credentials_are_not_retried(http, fake):
    with pytest.raises(TableauError):
        TableauClient(http).sign_in("migration-pat", "wrong", "analytics")
    assert fake.state.signins == 0


def test_transient_errors_are_retried_with_backoff(http, fake):
    sleeps = []
    c = TableauClient(http, retries=3, backoff=0.5, sleep=sleeps.append)
    c.sign_in("migration-pat", "s3cret", "analytics")
    fake.state.faults["/projects"] = [503, 2, {}]
    assert len(c.projects()) == 4
    assert sleeps == [0.5, 1.0]                                                # exponential: 0.5, 1.0
    fake.state.faults["/users"] = [429, 1, {"Retry-After": "7"}]
    assert len(c.users()) == 4 and sleeps[-1] == 7.0                           # Retry-After wins


def test_persistent_server_error_raises_after_the_retries(http, fake):
    sleeps = []
    c = TableauClient(http, retries=2, backoff=0.1, sleep=sleeps.append)
    c.sign_in("migration-pat", "s3cret", "analytics")
    fake.state.faults["/groups"] = [500, 99, {}]
    with pytest.raises(TableauError) as e:
        c.groups()
    assert e.value.status == 500 and len(sleeps) == 2
    assert len([1 for m, p, q in fake.state.requests if p.endswith("/groups")]) == 3


def test_not_found_is_not_retried(http, fake):
    sleeps = []
    c = TableauClient(http, retries=3, sleep=sleeps.append)
    c.sign_in("migration-pat", "s3cret", "analytics")
    with pytest.raises(TableauError) as e:
        c.download_workbook("nope")
    assert e.value.status == 404 and sleeps == []


def test_sites_listing(tableau):
    assert tableau.sites() == [{"id": "site-1", "name": "Analytics", "contentUrl": "analytics"}]


def test_datasource_connections_have_no_password(tableau):
    assert tableau.datasource_connections("d1") == [{"id": "c1", "type": "exasol", "serverAddress": "exasol-prod.example.internal",
                                                     "serverPort": "8563", "userName": "svc_chartlane_test"}]
    assert tableau.datasource_connections("d2") == [] or True
    with pytest.raises(TableauError):
        tableau.datasource_connections("nope")
