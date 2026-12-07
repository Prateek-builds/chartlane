# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Projects and permission editing over HTTP."""
from .conftest import wb_content

P = "/api/server/projects"


def names(resp):
    return [p["name"] for p in resp.json()]


def test_admin_creates_projects_creators_cannot_create_top_level(api):
    r = api.as_("ada").post(P, json={"name": "Sales", "description": "d"})
    assert r.status_code in (200, 201)
    p = r.json()
    assert p["name"] == "Sales" and p["parentId"] is None and p["ownerId"] == api.uid["ada"] and p["contentPermissions"] == "managed_by_owner"
    assert p["path"] == "Sales" and p["workbookCount"] == 0 and p["datasourceCount"] == 0 and set(p["capabilities"]) == {"Read", "Write", "ProjectLeader"}
    assert api.as_("carol").post(P, json={"name": "Mine"}).status_code == 403
    assert api.as_("vic").post(P, json={"name": "Mine"}).status_code == 403
    assert api.anon().post(P, json={"name": "Mine"}).status_code == 401


def test_name_rules(api):
    ada = api.as_("ada")
    ada.post(P, json={"name": "Sales"})
    assert ada.post(P, json={"name": "Sales"}).status_code == 409                    # same parent, same name
    assert ada.post(P, json={"name": "  "}).status_code == 422
    assert ada.post(P, json={"name": "x" * 300}).status_code == 422
    assert ada.post(P, json={"name": "Child", "parentId": 99999}).status_code in (404, 422)
    sid = names(ada.get(P)).index("Sales")
    parent = ada.get(P).json()[sid]["id"]
    assert ada.post(P, json={"name": "Sales", "parentId": parent}).status_code in (200, 201)     # same name under another parent is fine


def test_project_visibility(api):
    pid = api.project("Sales")
    hidden = api.project("Hidden")
    api.grant("projects", pid, ("group", api.gid["analysts"], ["Read"]))
    assert names(api.as_("erin").get(P)) == ["Sales"]
    assert names(api.as_("lee").get(P)) == []
    assert sorted(names(api.as_("ada").get(P))) == ["Hidden", "Sales"]
    assert api.as_("lee").get("%s/%d" % (P, pid)).status_code == 404                  # no existence leak
    assert api.as_("erin").get("%s/%d" % (P, hidden)).status_code == 404
    assert api.as_("erin").get("%s/%d" % (P, pid)).json()["capabilities"] == ["Read"]


def test_leader_creates_nested_projects_and_edits(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("user", api.uid["lee"], ["Read", "ProjectLeader"]))
    lee = api.as_("lee")
    r = lee.post(P, json={"name": "Reports", "parentId": pid})
    assert r.status_code in (200, 201) and r.json()["path"] == "Sales / Reports"
    rid = r.json()["id"]
    assert lee.patch("%s/%d" % (P, rid), json={"name": "Reports 2", "description": "x"}).json()["name"] == "Reports 2"
    assert api.as_("pat").post(P, json={"name": "Nope", "parentId": pid}).status_code in (403, 404)
    assert lee.delete("%s/%d" % (P, rid)).status_code in (200, 204)
    assert lee.get("%s/%d" % (P, rid)).status_code == 404


def test_patch_move_and_cycles(api):
    a, b = api.project("A"), api.project("B")
    c = api.project("C", parent=a)
    ada = api.as_("ada")
    assert ada.patch("%s/%d" % (P, c), json={"parentId": b}).json()["path"] == "B / C"
    assert ada.patch("%s/%d" % (P, a), json={"parentId": c}).status_code == 422       # into its own descendant
    assert ada.patch("%s/%d" % (P, b), json={"parentId": b}).status_code == 422
    assert ada.patch("%s/%d" % (P, a), json={"parentId": c}).status_code == 422
    d = api.project("C")                                                                # sibling clash on move
    assert ada.patch("%s/%d" % (P, d), json={"parentId": b}).status_code == 409


def test_owner_change_and_content_permission_mode(api):
    pid = api.project("Sales")
    ada = api.as_("ada")
    r = ada.patch("%s/%d" % (P, pid), json={"ownerId": api.uid["carol"], "contentPermissions": "locked_to_project"})
    assert r.status_code == 200 and r.json()["ownerId"] == api.uid["carol"] and r.json()["contentPermissions"] == "locked_to_project"
    assert ada.patch("%s/%d" % (P, pid), json={"contentPermissions": "bogus"}).status_code == 422
    assert ada.patch("%s/%d" % (P, pid), json={"ownerId": api.uid["uma"]}).status_code == 422     # unlicensed cannot own
    assert ada.patch("%s/%d" % (P, pid), json={"ownerId": 424242}).status_code in (404, 422)


def test_delete_project_cascades_content(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    child = api.project("Inner", parent=pid)
    pat = api.as_("pat")
    wb = pat.post("/api/server/workbooks/publish", json={"name": "W", "projectId": pid, "content": wb_content()})
    assert wb.status_code == 201
    assert api.as_("lee").delete("%s/%d" % (P, pid)).status_code in (403, 404)        # not a leader
    assert api.as_("ada").delete("%s/%d" % (P, pid)).status_code in (200, 204)
    assert api.as_("ada").get("/api/server/workbooks/%d" % wb.json()["id"]).status_code == 404
    assert api.as_("ada").get("%s/%d" % (P, child)).status_code == 404


def test_project_counts(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    api.as_("pat").post("/api/server/workbooks/publish", json={"name": "W1", "projectId": pid, "content": wb_content()})
    api.as_("pat").post("/api/server/workbooks/publish", json={"name": "W2", "projectId": pid, "content": wb_content()})
    p = [x for x in api.as_("ada").get(P).json() if x["id"] == pid][0]
    assert p["workbookCount"] == 2 and p["datasourceCount"] == 0


# ---------------------------------------------------------------- permission editing
def rules_by(resp):
    body = resp.json() if hasattr(resp, "json") else resp
    return {(r["granteeType"], r["granteeId"]): r["capabilities"] for r in body["rules"]}


def test_get_and_put_project_permissions(api):
    pid = api.project("Sales")
    ada = api.as_("ada")
    body = ada.get("%s/%d/permissions" % (P, pid)).json()
    assert body == {"locked": False, "source": None, "editable": True, "rules": []}
    api.grant("projects", pid, ("group", api.gid["analysts"], ["Read"]), ("user", api.uid["pat"], ["Write"], "deny"))
    got = ada.get("%s/%d/permissions" % (P, pid))
    assert rules_by(got) == {("group", api.gid["analysts"]): {"Read": "allow"}, ("user", api.uid["pat"]): {"Write": "deny"}}
    names_ = {r["granteeName"] for r in got.json()["rules"]}
    assert names_ == {"analysts", "pat"}
    api.grant("projects", pid)                                                         # empty replacement clears
    assert ada.get("%s/%d/permissions" % (P, pid)).json()["rules"] == []


def test_put_permission_validation(api):
    pid = api.project("Sales")
    ada = api.as_("ada")
    put = lambda rules: ada.put("%s/%d/permissions" % (P, pid), json={"rules": rules})
    assert put([{"granteeType": "group", "granteeId": api.gid["analysts"], "capabilities": {"Bogus": "allow"}}]).status_code == 422
    assert put([{"granteeType": "group", "granteeId": api.gid["analysts"], "capabilities": {"Read": "maybe"}}]).status_code == 422
    assert put([{"granteeType": "robot", "granteeId": 1, "capabilities": {"Read": "allow"}}]).status_code == 422
    assert put([{"granteeType": "group", "granteeId": 99999, "capabilities": {"Read": "allow"}}]).status_code in (404, 422)
    assert put([{"granteeType": "group", "granteeId": api.gid["analysts"], "capabilities": {"Delete": "allow"}}]).status_code == 422   # a workbook capability, not a project one


def test_only_leaders_admins_owners_edit_project_permissions(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]), ("user", api.uid["lee"], ["ProjectLeader"]))
    rule = [{"granteeType": "group", "granteeId": api.gid["analysts"], "capabilities": {"Read": "allow"}}]
    assert api.as_("pat").put("%s/%d/permissions" % (P, pid), json={"rules": rule}).status_code == 403   # has Read, so 403 not 404
    assert api.as_("erin").put("%s/%d/permissions" % (P, pid), json={"rules": rule}).status_code == 404
    assert api.as_("lee").put("%s/%d/permissions" % (P, pid), json={"rules": rule}).status_code == 200
    assert api.as_("carol").get("%s/%d/permissions" % (P, pid)).status_code == 404


def test_effective_permissions_endpoint(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    assert sorted(api.as_("pat").get("%s/%d/permissions/effective" % (P, pid)).json()["capabilities"]) == ["Read", "Write"]
    got = api.as_("ada").get("%s/%d/permissions/effective?userId=%d" % (P, pid, api.uid["vic"])).json()
    assert got["userId"] == api.uid["vic"] and got["capabilities"] == ["Read"]                 # viewer ceiling
    assert api.as_("pat").get("%s/%d/permissions/effective?userId=%d" % (P, pid, api.uid["vic"])).status_code == 403


def test_default_templates_apply_to_new_content_and_copy_to_nested(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    api.default_grant(pid, "workbooks", ("group", api.gid["analysts"], ["Read", "Filter"]))
    got = api.as_("ada").get("%s/%d/default-permissions/workbooks" % (P, pid)).json()
    assert rules_by(got) == {("group", api.gid["analysts"]): {"Read": "allow", "Filter": "allow"}}
    wb = api.as_("pat").post("/api/server/workbooks/publish", json={"name": "W", "projectId": pid, "content": wb_content()}).json()
    assert sorted(api.as_("erin").get("/api/server/workbooks/%d" % wb["id"]).json()["capabilities"]) == ["Filter", "Read"]
    child = api.project("Child", parent=pid)
    got = api.as_("ada").get("%s/%d/default-permissions/workbooks" % (P, child)).json()
    assert len(got["rules"]) == 1                                                      # the parent's template was copied into the new child
    assert api.as_("erin").put("%s/%d/default-permissions/workbooks" % (P, pid), json={"rules": []}).status_code in (403, 404)


def test_workbook_permission_editing_and_locking(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    wb = api.as_("pat").post("/api/server/workbooks/publish", json={"name": "W", "projectId": pid, "content": wb_content()}).json()
    url = "/api/server/workbooks/%d/permissions" % wb["id"]
    pat = api.as_("pat")
    got = pat.get(url).json()
    assert got["locked"] is False and got["editable"] is True and got["rules"] == []
    assert pat.put(url, json={"rules": [{"granteeType": "group", "granteeId": api.gid["analysts"], "capabilities": {"Read": "allow", "Filter": "allow"}}]}).status_code == 200
    assert sorted(api.as_("erin").get("/api/server/workbooks/%d" % wb["id"]).json()["capabilities"]) == ["Filter", "Read"]
    assert api.as_("erin").put(url, json={"rules": []}).status_code == 403                # can read but not ChangePermissions
    assert api.as_("lee").get(url).status_code == 404
    # lock the project: item rules become read-only and the template applies
    api.default_grant(pid, "workbooks", ("group", api.gid["finance"], ["Read"]))
    assert api.as_("ada").patch("%s/%d" % (P, pid), json={"contentPermissions": "locked_to_project"}).status_code == 200
    got = pat.get(url).json()
    assert got["locked"] is True and got["editable"] is False and got["source"] == {"type": "project", "id": pid}
    assert rules_by(got) == {("group", api.gid["finance"]): {"Read": "allow"}}
    assert api.as_("ada").put(url, json={"rules": []}).status_code == 409
    assert api.as_("erin").get("/api/server/workbooks/%d" % wb["id"]).status_code == 404   # analysts lost access under the template
    assert api.as_("lee").get("/api/server/workbooks/%d" % wb["id"]).status_code == 200    # finance has it


def test_permission_changes_are_logged(api):
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["analysts"], ["Read"]))
    log = api.as_("ada").get("/api/server/usage-log?action=permissions").json()
    assert any(e["itemType"] == "project" and e["itemId"] == pid for e in log)
