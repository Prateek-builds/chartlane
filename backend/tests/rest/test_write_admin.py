# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from tests.rest.conftest import V


def test_user_lifecycle(api, rest, source_site):
    ada, erin = rest.as_("ada"), rest.as_("erin")
    body = {"user": {"name": "zed", "siteRole": "Explorer", "password": "zedpass123", "fullName": "Zed Z", "email": "zed@example.org"}}
    assert erin.post(rest.url("/users"), json=body).status_code == 403
    r = ada.post(rest.url("/users"), json=body)
    assert r.status_code == 201, r.text
    u = r.json()["user"]
    assert u["name"] == "zed" and u["siteRole"] == "Explorer" and u["fullName"] == "Zed Z"
    assert ada.post(rest.url("/users"), json=body).status_code == 409
    # the new user can sign in
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    assert c.post(V + "/auth/signin", json={"credentials": {"name": "zed", "password": "zedpass123", "site": {"contentUrl": ""}}}).status_code == 200
    r = ada.put(rest.url("/users/%s" % u["id"]), json={"user": {"siteRole": "Viewer", "fullName": "Zed Zed", "password": "newpass1234"}})
    assert r.status_code == 200 and r.json()["user"]["siteRole"] == "Viewer" and r.json()["user"]["fullName"] == "Zed Zed"
    assert c.post(V + "/auth/signin", json={"credentials": {"name": "zed", "password": "newpass1234", "site": {"contentUrl": ""}}}).status_code == 200
    assert ada.put(rest.url("/users/%s" % u["id"]), json={"user": {"siteRole": "Wizard"}}).status_code == 400
    assert ada.delete(rest.url("/users/%s" % u["id"])).status_code == 204
    assert ada.get(rest.url("/users/%s" % u["id"])).status_code == 404
    no_pw = ada.post(rest.url("/users"), json={"user": {"name": "nopw", "siteRole": "Viewer"}})
    assert no_pw.status_code == 201
    assert ada.post(rest.url("/users"), json={"user": {"siteRole": "Viewer"}}).json()["error"]["code"] == "400002"


def test_group_lifecycle_and_membership(api, rest, source_site):
    ada, erin = rest.as_("ada"), rest.as_("erin")
    assert erin.post(rest.url("/groups"), json={"group": {"name": "ops"}}).status_code == 403
    g = ada.post(rest.url("/groups"), json={"group": {"name": "ops"}})
    assert g.status_code == 201
    gid = g.json()["group"]["id"]
    assert ada.post(rest.url("/groups"), json={"group": {"name": "ops"}}).json()["error"]["code"] == "409002"
    assert ada.put(rest.url("/groups/%s" % gid), json={"group": {"name": "ops2"}}).json()["group"]["name"] == "ops2"
    r = ada.post(rest.url("/groups/%s/users" % gid), json={"user": {"id": str(api.uid["erin"])}})
    assert r.status_code == 200 and r.json()["user"]["id"] == str(api.uid["erin"])
    ada.post(rest.url("/groups/%s/users" % gid), json={"user": {"id": str(api.uid["vic"])}})
    names = {m["name"] for m in ada.get(rest.url("/groups/%s/users" % gid)).json()["users"]["user"]}
    assert names == {"erin", "vic"}
    assert ada.delete(rest.url("/groups/%s/users/%s" % (gid, api.uid["erin"]))).status_code == 204
    assert {m["name"] for m in ada.get(rest.url("/groups/%s/users" % gid)).json()["users"]["user"]} == {"vic"}
    assert ada.post(rest.url("/groups/%s/users" % gid), json={"user": {"id": "99999"}}).status_code == 404
    assert ada.delete(rest.url("/groups/%s" % gid)).status_code == 204
    assert ada.get(rest.url("/groups/%s/users" % gid)).status_code == 404


def test_project_lifecycle(api, rest, source_site):
    ada, carol = rest.as_("ada"), rest.as_("carol")
    r = ada.post(rest.url("/projects"), json={"project": {"name": "Finance", "description": "d", "contentPermissions": "LockedToProject"}})
    assert r.status_code == 201, r.text
    p = r.json()["project"]
    assert p["name"] == "Finance" and p["contentPermissions"] == "LockedToProject"
    assert ada.post(rest.url("/projects"), json={"project": {"name": "Finance"}}).json()["error"]["code"] == "409005"
    sub = ada.post(rest.url("/projects"), json={"project": {"name": "Q1", "parentProjectId": p["id"]}})
    assert sub.status_code == 201 and sub.json()["project"]["parentProjectId"] == p["id"]
    assert rest.as_("erin").post(rest.url("/projects"), json={"project": {"name": "Nope"}}).status_code == 403
    r = ada.put(rest.url("/projects/%s" % p["id"]), json={"project": {"name": "Finance2", "contentPermissions": "ManagedByOwner"}})
    assert r.status_code == 200 and r.json()["project"]["name"] == "Finance2" and r.json()["project"]["contentPermissions"] == "ManagedByOwner"
    assert ada.delete(rest.url("/projects/%s" % sub.json()["project"]["id"])).status_code == 204
    assert ada.delete(rest.url("/projects/%s" % p["id"])).status_code == 204
    assert ada.get(rest.url("/projects/%s" % p["id"])).status_code == 404
    assert ada.post(rest.url("/projects"), json={"project": {"name": "Bad", "contentPermissions": "Weird"}}).status_code == 400


def test_xml_request_creates_group(api, rest, source_site):
    r = rest.as_("ada").post(rest.url("/groups"), content='<tsRequest><group name="xmlgroup"/></tsRequest>', headers={"Content-Type": "application/xml"})
    assert r.status_code == 201 and r.json()["group"]["name"] == "xmlgroup"
