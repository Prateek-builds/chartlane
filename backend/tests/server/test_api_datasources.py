# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Published data sources, certification, links to workbooks."""
from .conftest import wb_content

D = "/api/server/datasources"
W = "/api/server/workbooks"


def ds_content(name="Sales DS"):
    return {"chartlane": "0.1", "name": name, "connection": {"kind": "trino", "catalog": "x"}, "fields": [{"name": "Sales", "type": "real"}]}


def setup(api):
    pid = api.project("Shared")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    api.default_grant(pid, "datasources", ("group", api.gid["analysts"], ["Read", "Connect"]), ("group", api.gid["finance"], ["Read", "Connect"]))
    api.default_grant(pid, "workbooks", ("group", api.gid["analysts"], ["Read"]))
    return pid


def publish_ds(api, user, pid, name="Sales DS", **kw):
    body = {"name": name, "projectId": pid, "content": ds_content(name), "connectionType": "trino"}
    body.update(kw)
    return api.as_(user).post(D + "/publish", json=body)


def test_publish_datasource_and_revisions(api):
    pid = setup(api)
    r = publish_ds(api, "pat", pid, description="Sales facts", tags=["core"])
    assert r.status_code == 201
    ds = r.json()
    assert ds["name"] == "Sales DS" and ds["connectionType"] == "trino" and ds["certified"] is False and ds["currentRevision"] == 1 and ds["ownerId"] == api.uid["pat"]
    assert publish_ds(api, "pat", pid).status_code == 409
    r = publish_ds(api, "pat", pid, overwrite=True, comment="v2")
    assert r.status_code in (200, 201) and r.json()["currentRevision"] == 2 and r.json()["id"] == ds["id"]
    revs = api.as_("pat").get("%s/%d/revisions" % (D, ds["id"])).json()
    assert [x["number"] for x in revs] == [2, 1]
    assert api.as_("pat").get("%s/%d/content?revision=1" % (D, ds["id"])).json() == ds_content()
    r = api.as_("pat").put("%s/%d/content" % (D, ds["id"]), json={"content": ds_content("x")})
    assert r.json()["currentRevision"] == 3
    assert api.as_("pat").post("%s/%d/revisions/1/restore" % (D, ds["id"])).json()["currentRevision"] == 4


def test_datasource_publish_permissions_and_visibility(api):
    pid = setup(api)
    assert publish_ds(api, "vic", pid).status_code == 403
    assert publish_ds(api, "erin", pid).status_code == 403
    ds = publish_ds(api, "pat", pid).json()
    assert sorted(api.as_("erin").get("%s/%d" % (D, ds["id"])).json()["capabilities"]) == ["Connect", "Read"]
    assert api.as_("vic").get("%s/%d" % (D, ds["id"])).json()["capabilities"] == ["Read"]           # viewer cannot connect
    assert api.as_("carol").get("%s/%d" % (D, ds["id"])).status_code == 404
    assert [d["name"] for d in api.as_("erin").get(D).json()["items"]] == ["Sales DS"]
    assert api.as_("carol").get(D).json()["total"] == 0


def test_certification(api):
    pid = setup(api)
    ds = publish_ds(api, "pat", pid).json()
    url = "%s/%d/certify" % (D, ds["id"])
    assert api.as_("pat").post(url, json={"certified": True, "note": "ok"}).status_code == 403            # the owner is not enough
    assert api.as_("erin").post(url, json={"certified": True}).status_code == 403
    assert api.as_("carol").post(url, json={"certified": True}).status_code == 404
    r = api.as_("ada").post(url, json={"certified": True, "note": "Golden source"})
    assert r.status_code == 200 and r.json()["certified"] is True and r.json()["certificationNote"] == "Golden source"
    api.grant("projects", pid, ("user", api.uid["lee"], ["Read", "ProjectLeader"]), ("group", api.gid["finance"], ["Read", "Write"]))
    assert api.as_("lee").post(url, json={"certified": False}).status_code == 200                              # a project leader may
    assert api.as_("pat").get("%s/%d" % (D, ds["id"])).json()["certified"] is False
    assert api.as_("ada").post(url, json={"certified": True, "note": "again"}).status_code == 200
    publish_ds(api, "pat", pid, overwrite=True)
    assert api.as_("pat").get("%s/%d" % (D, ds["id"])).json()["certified"] is True                           # re-publishing keeps certification
    assert api.as_("ada").get("/api/server/usage-log?action=certify").json()


def test_workbook_links_to_published_datasource(api):
    pid = setup(api)
    ds = publish_ds(api, "pat", pid).json()
    wb = api.as_("pat").post(W + "/publish", json={"name": "Uses DS", "projectId": pid, "content": wb_content("Uses DS", published=ds["id"])})
    assert wb.status_code == 201
    uses = wb.json()["usesDatasources"]
    assert uses == [{"id": ds["id"], "name": "Sales DS", "certified": False, "accessible": True}]
    usage = api.as_("pat").get("%s/%d/usage" % (D, ds["id"])).json()
    assert [w["name"] for w in usage["workbooks"]] == ["Uses DS"] and usage["hidden"] == 0
    # erin (Read on the workbook) sees it; a user who cannot read the workbook only adds to `hidden`
    wb2 = api.as_("pat").post(W + "/publish", json={"name": "Private use", "projectId": pid, "content": wb_content("Private use", published=ds["id"])}).json()
    api.grant("workbooks", wb2["id"], as_="pat")                                   # clear its rules: analysts lose access
    usage = api.as_("erin").get("%s/%d/usage" % (D, ds["id"])).json()
    assert [w["name"] for w in usage["workbooks"]] == ["Uses DS"] and usage["hidden"] == 1


def test_publishing_workbook_needs_connect_and_valid_reference(api):
    pid = setup(api)
    ds = publish_ds(api, "pat", pid).json()
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]), ("user", api.uid["lee"], ["Read", "Write"]))
    # lee is a Creator in finance; the template grants finance Connect, so lee can use it...
    assert api.as_("lee").post(W + "/publish", json={"name": "L1", "projectId": pid, "content": wb_content("L1", published=ds["id"])}).status_code == 201
    # ...but after the template rules are cleared on the data source, nobody but the owner can connect
    api.grant("datasources", ds["id"], ("group", api.gid["finance"], ["Read"]), as_="pat")
    r = api.as_("lee").post(W + "/publish", json={"name": "L2", "projectId": pid, "content": wb_content("L2", published=ds["id"])})
    assert r.status_code == 403
    assert api.as_("pat").post(W + "/publish", json={"name": "P1", "projectId": pid, "content": wb_content("P1", published=ds["id"])}).status_code == 201
    r = api.as_("pat").post(W + "/publish", json={"name": "P2", "projectId": pid, "content": wb_content("P2", published=987654)})
    assert r.status_code == 422


def test_relinking_on_new_revision(api):
    pid = setup(api)
    a, b = publish_ds(api, "pat", pid, "A").json(), publish_ds(api, "pat", pid, "B").json()
    wb = api.as_("pat").post(W + "/publish", json={"name": "W", "projectId": pid, "content": wb_content("W", published=a["id"])}).json()
    r = api.as_("pat").put("%s/%d/content" % (W, wb["id"]), json={"content": wb_content("W", published=b["id"])})
    assert r.status_code == 200
    assert [u["name"] for u in api.as_("pat").get("%s/%d" % (W, wb["id"])).json()["usesDatasources"]] == ["B"]
    assert api.as_("pat").get("%s/%d/usage" % (D, a["id"])).json() == {"workbooks": [], "hidden": 0}


def test_delete_datasource_blocked_while_in_use(api):
    pid = setup(api)
    ds = publish_ds(api, "pat", pid).json()
    wb = api.as_("pat").post(W + "/publish", json={"name": "W", "projectId": pid, "content": wb_content("W", published=ds["id"])}).json()
    r = api.as_("pat").delete("%s/%d" % (D, ds["id"]))
    assert r.status_code == 409 and "1" in r.json()["detail"]
    assert api.as_("pat").delete("%s/%d" % (W, wb["id"])).status_code in (200, 204)
    assert api.as_("erin").delete("%s/%d" % (D, ds["id"])).status_code == 403
    assert api.as_("pat").delete("%s/%d" % (D, ds["id"])).status_code in (200, 204)
    assert api.as_("pat").get("%s/%d" % (D, ds["id"])).status_code == 404


def test_download_and_move_datasource(api):
    pid = setup(api)
    other = api.project("Other")
    ds = publish_ds(api, "pat", pid).json()
    r = api.as_("pat").get("%s/%d/download" % (D, ds["id"]))
    assert r.status_code == 200 and "Sales DS" in r.headers["content-disposition"] and r.json() == ds_content()
    assert api.as_("erin").get("%s/%d/download" % (D, ds["id"])).status_code == 403
    api.grant("projects", other, ("group", api.gid["finance"], ["Read", "Write"]))
    r = api.as_("pat").post("%s/%d/move" % (D, ds["id"]), json={"projectId": other})
    assert r.status_code == 200 and r.json()["projectPath"] == "Other"


def test_datasource_content_validation(api):
    pid = setup(api)
    for bad in ([], "x", None):
        assert publish_ds(api, "pat", pid, "Bad", content=bad).status_code == 422
