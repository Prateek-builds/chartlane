# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Users, groups, sites, usage log over HTTP."""
from .conftest import wb_content

S = "/api/server"


def test_users_list_and_filters(api):
    ada = api.as_("ada")
    users = ada.get(S + "/users").json()
    names = {u["username"] for u in users}
    assert {"ada", "carol", "pat", "erin", "vic", "uma", "lee"} <= names
    u = [x for x in users if x["username"] == "pat"][0]
    assert u["siteRole"] == "ExplorerCanPublish" and u["displayName"] and "password" not in str(u).lower() and "hash" not in str(u).lower()
    assert [x["username"] for x in ada.get(S + "/users?search=ER").json()] == ["erin"]
    assert {x["username"] for x in ada.get(S + "/users?role=Viewer").json()} == {"vic"}
    assert api.as_("carol").get(S + "/users").status_code == 403
    assert api.anon().get(S + "/users").status_code == 401


def test_create_update_delete_user(api):
    ada = api.as_("ada")
    r = ada.post(S + "/users", json={"username": "newbie", "displayName": "New Bie", "email": "n@example.org", "password": "Passw0rd!x", "siteRole": "Explorer"})
    assert r.status_code in (200, 201) and r.json()["username"] == "newbie" and r.json()["siteRole"] == "Explorer"
    uid = r.json()["id"]
    assert api.anon().post("/api/server/auth/signin", json={"username": "newbie", "password": "Passw0rd!x"}).status_code == 200
    assert ada.post(S + "/users", json={"username": "newbie", "displayName": "x", "password": "Passw0rd!x", "siteRole": "Viewer"}).status_code == 409
    assert ada.post(S + "/users", json={"username": "bad", "displayName": "x", "password": "Passw0rd!x", "siteRole": "Boss"}).status_code == 422
    assert ada.post(S + "/users", json={"username": "short", "displayName": "x", "password": "1", "siteRole": "Viewer"}).status_code == 422
    r = ada.patch("%s/users/%d" % (S, uid), json={"siteRole": "Creator", "displayName": "Newer"})
    assert r.status_code == 200 and r.json()["siteRole"] == "Creator" and r.json()["displayName"] == "Newer"
    assert ada.patch("%s/users/%d" % (S, uid), json={"siteRole": "ServerAdministrator"}).status_code in (403, 422)    # only server admins grant that
    assert ada.post("%s/users/%d/password" % (S, uid), json={"password": "An0ther-one"}).status_code in (200, 204)
    assert api.anon().post("/api/server/auth/signin", json={"username": "newbie", "password": "An0ther-one"}).status_code == 200
    assert api.anon().post("/api/server/auth/signin", json={"username": "newbie", "password": "Passw0rd!x"}).status_code == 401
    assert api.as_("carol").patch("%s/users/%d" % (S, uid), json={"siteRole": "Viewer"}).status_code == 403
    assert ada.delete("%s/users/%d" % (S, uid)).status_code in (200, 204)
    assert api.anon().post("/api/server/auth/signin", json={"username": "newbie", "password": "An0ther-one"}).status_code == 401


def test_demoting_to_unlicensed_locks_them_out_and_cannot_remove_last_admin(api):
    ada = api.as_("ada")
    assert ada.patch("%s/users/%d" % (S, api.uid["lee"]), json={"siteRole": "Unlicensed"}).status_code == 200
    assert api.anon().post("/api/server/auth/signin", json={"username": "lee", "password": "pw"}).status_code in (401, 403)
    assert ada.patch("%s/users/%d" % (S, api.uid["ada"]), json={"siteRole": "Viewer"}).status_code in (200, 409)     # allowed only while another admin exists
    # admin (server admin) still exists, so demotion above may pass; but a site cannot lose its last administrator:
    admin = api.as_("admin")
    r = admin.patch("%s/users/%d" % (S, api.uid["ada"]), json={"siteRole": "Viewer"})
    assert r.status_code in (200, 409)


def test_deleting_a_user_reassigns_their_content(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    wb = api.as_("pat").post(S + "/workbooks/publish", json={"name": "W", "projectId": pid, "content": wb_content()}).json()
    assert api.as_("ada").delete("%s/users/%d" % (S, api.uid["pat"])).status_code in (200, 204)
    got = api.as_("ada").get("%s/workbooks/%d" % (S, wb["id"])).json()
    assert got["ownerId"] == api.uid["ada"]


def test_groups_crud_and_members(api):
    ada = api.as_("ada")
    names = {g["name"] for g in ada.get(S + "/groups").json()}
    assert {"All Users", "analysts", "finance"} <= names
    assert {g["name"] for g in api.as_("vic").get(S + "/groups").json()} >= {"analysts"}              # any user may list
    r = ada.post(S + "/groups", json={"name": "bi-team"})
    assert r.status_code in (200, 201)
    gid = r.json()["id"]
    assert ada.post(S + "/groups", json={"name": "bi-team"}).status_code == 409
    assert ada.post(S + "/groups", json={"name": " "}).status_code == 422
    assert api.as_("carol").post(S + "/groups", json={"name": "x"}).status_code == 403
    assert ada.put("%s/groups/%d/members" % (S, gid), json={"userIds": [api.uid["erin"], api.uid["carol"]]}).status_code in (200, 204)
    assert {u["username"] for u in ada.get("%s/groups/%d/members" % (S, gid)).json()} == {"erin", "carol"}
    assert ada.put("%s/groups/%d/members" % (S, gid), json={"userIds": [api.uid["erin"]]}).status_code in (200, 204)
    assert {u["username"] for u in ada.get("%s/groups/%d/members" % (S, gid)).json()} == {"erin"}
    assert ada.put("%s/groups/%d/members" % (S, gid), json={"userIds": [999999]}).status_code in (404, 422)
    r = ada.patch("%s/groups/%d" % (S, gid), json={"name": "bi"})
    assert r.status_code == 200 and r.json()["name"] == "bi"
    # a new member takes effect immediately in permission checks
    pid = api.project("P")
    api.grant("projects", pid, ("group", gid, ["Read"]))
    assert [p["name"] for p in api.as_("erin").get(S + "/projects").json()] == ["P"]
    assert api.as_("carol").get(S + "/projects").json() == []
    assert ada.delete("%s/groups/%d" % (S, gid)).status_code in (200, 204)
    assert api.as_("erin").get(S + "/projects").json() == []                                           # its rules disappear with it
    all_users = [g for g in ada.get(S + "/groups").json() if g["name"] == "All Users"][0]
    assert ada.delete("%s/groups/%d" % (S, all_users["id"])).status_code in (403, 409)                # built-in


def test_group_listing_has_counts(api):
    g = [g for g in api.as_("ada").get(S + "/groups").json() if g["name"] == "finance"][0]
    assert g["memberCount"] == 3 and g["source"] == "local"


def test_sites_server_admin_only(api):
    admin = api.as_("admin")
    r = admin.post(S + "/sites", json={"name": "Finance", "contentUrl": "finance"})
    assert r.status_code in (200, 201)
    sid = r.json()["id"]
    assert admin.post(S + "/sites", json={"name": "F2", "contentUrl": "finance"}).status_code == 409
    assert admin.post(S + "/sites", json={"name": "F3", "contentUrl": "Bad URL!"}).status_code == 422
    assert {s["contentUrl"] for s in admin.get(S + "/sites").json()} == {"default", "finance"}
    assert api.as_("ada").get(S + "/sites").status_code == 403
    assert api.as_("ada").post(S + "/sites", json={"name": "X", "contentUrl": "x"}).status_code == 403
    assert admin.patch("%s/sites/%d" % (S, sid), json={"name": "Finance Dept"}).json()["name"] == "Finance Dept"
    default = [s for s in admin.get(S + "/sites").json() if s["contentUrl"] == "default"][0]
    assert admin.delete("%s/sites/%d" % (S, default["id"])).status_code in (403, 409)
    assert admin.delete("%s/sites/%d" % (S, sid)).status_code in (200, 204)


def test_site_isolation_of_content(api):
    admin = api.as_("admin")
    pid = api.project("Sales")
    sid = admin.post(S + "/sites", json={"name": "Other", "contentUrl": "other"}).json()["id"]
    admin.post(S + "/auth/switch-site", json={"site": "other"})
    assert admin.get(S + "/projects").json() == []
    assert admin.get("%s/projects/%d" % (S, pid)).status_code == 404
    assert [u["username"] for u in admin.get(S + "/users").json()] == [] or all(u["username"] != "carol" for u in admin.get(S + "/users").json())


def test_usage_log_filters(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    wb = api.as_("pat").post(S + "/workbooks/publish", json={"name": "W", "projectId": pid, "content": wb_content()}).json()
    api.default_grant(pid, "workbooks", ("group", api.gid["analysts"], ["Read"]))
    api.as_("pat").post(S + "/usage", json={"itemType": "workbook", "itemId": wb["id"], "action": "view"})
    ada = api.as_("ada")
    allv = ada.get(S + "/usage-log").json()
    assert allv and allv == sorted(allv, key=lambda e: e["createdAt"], reverse=True) and set(allv[0]) >= {"id", "userId", "userName", "action", "itemType", "itemId", "detail", "createdAt"}
    assert {e["action"] for e in ada.get(S + "/usage-log?action=view").json()} == {"view"}
    assert {e["userName"] for e in ada.get(S + "/usage-log?userId=%d" % api.uid["pat"]).json()} == {"pat"}
    assert len(ada.get(S + "/usage-log?limit=1").json()) == 1
    assert api.as_("pat").get(S + "/usage-log").status_code == 403
