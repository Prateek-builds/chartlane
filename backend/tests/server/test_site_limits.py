# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Site limits (checklist S23): content and user quotas set by server administrators."""
from .conftest import wb_content

S = "/api/server"


def setlimits(api, **limits):
    r = api.as_("admin").patch("%s/sites/%d" % (S, api.site_id), json={"limits": limits})
    assert r.status_code == 200, r.text
    return r.json()


def publish(api, name, user="ada", **kw):
    body = {"name": name, "projectId": api.pid, "content": wb_content(name)}
    body.update(kw)
    return api.as_(user).post(S + "/workbooks/publish", json=body)


def test_limits_are_validated_shown_and_server_admin_only(api):
    site = setlimits(api, maxWorkbooks=5, maxContentMb=2)
    assert site["limits"] == {"maxWorkbooks": 5, "maxDatasources": None, "maxUsers": None, "maxContentMb": 2}
    assert [s["limits"]["maxWorkbooks"] for s in api.as_("admin").get(S + "/sites").json() if s["id"] == api.site_id] == [5]
    for bad in ({"maxWorkbooks": 0}, {"maxUsers": -3}, {"maxContentMb": "big"}, {"maxWorkbooks": 1.5}, {"bogus": 1}):
        assert api.as_("admin").patch("%s/sites/%d" % (S, api.site_id), json={"limits": bad}).status_code == 422, bad
    assert api.as_("ada").patch("%s/sites/%d" % (S, api.site_id), json={"limits": {"maxWorkbooks": 1}}).status_code == 403
    assert setlimits(api, maxWorkbooks=None)["limits"]["maxWorkbooks"] is None                        # null = unlimited


def test_workbook_quota(api):
    api.pid = api.project("Sales")
    assert publish(api, "W1").status_code == 201
    setlimits(api, maxWorkbooks=1)
    r = publish(api, "W2")
    assert r.status_code == 409 and "limit" in r.json()["detail"].lower()
    assert publish(api, "W1", overwrite=True).status_code in (200, 201)                              # a new revision is not a new workbook
    wid = api.as_("ada").get(S + "/workbooks").json()["items"][0]["id"]
    assert api.as_("ada").delete("%s/workbooks/%d" % (S, wid)).status_code in (200, 204)
    assert publish(api, "W2").status_code == 201


def test_datasource_quota(api):
    api.pid = api.project("Sales")
    pub = lambda n: api.as_("ada").post(S + "/datasources/publish", json={"name": n, "projectId": api.pid, "content": {"name": n}})
    setlimits(api, maxDatasources=1)
    assert pub("A").status_code == 201 and pub("B").status_code == 409


def test_content_size_quota(api):
    api.pid = api.project("Sales")
    setlimits(api, maxContentMb=1)
    big = wb_content("Big"); big["notes"] = "x" * (2 * 1024 * 1024)
    assert publish(api, "Big", content=big).status_code == 413
    assert publish(api, "Small").status_code == 201
    wid = api.as_("ada").get(S + "/workbooks").json()["items"][0]["id"]
    assert api.as_("ada").put("%s/workbooks/%d/content" % (S, wid), json={"content": big}).status_code == 413      # saving a revision too


def test_user_quota(api):
    ada = api.as_("ada")
    n = len(ada.get(S + "/users").json())
    setlimits(api, maxUsers=n)
    r = ada.post(S + "/users", json={"username": "extra", "displayName": "Extra", "password": "Passw0rd!x", "siteRole": "Viewer"})
    assert r.status_code == 409 and "limit" in r.json()["detail"].lower()
    setlimits(api, maxUsers=n + 1)
    assert ada.post(S + "/users", json={"username": "extra", "displayName": "Extra", "password": "Passw0rd!x", "siteRole": "Viewer"}).status_code == 201
