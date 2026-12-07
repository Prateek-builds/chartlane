# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Publish, revisions, download, move, delete, thumbnails, listing over HTTP."""
import copy

from .conftest import wb_content

W = "/api/server/workbooks"
P = "/api/server/projects"


def setup_sales(api, template=True):
    """Project Sales: finance may Read+Write; template gives analysts Read+Filter on new workbooks. pat (finance) is the publisher."""
    pid = api.project("Sales")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    if template:
        api.default_grant(pid, "workbooks", ("group", api.gid["analysts"], ["Read", "Filter"]))
    return pid


def publish(api, user, pid, name="Q1", content=None, **kw):
    body = {"name": name, "projectId": pid, "content": content if content is not None else wb_content(name)}
    body.update(kw)
    return api.as_(user).post(W + "/publish", json=body)


def test_publish_creates_workbook_revision_one_and_views(api):
    pid = setup_sales(api)
    r = publish(api, "pat", pid, "Q1", description="Quarterly", tags=["finance", "q1"], comment="first")
    assert r.status_code == 201
    wb = r.json()
    assert wb["name"] == "Q1" and wb["projectId"] == pid and wb["projectPath"] == "Sales" and wb["ownerId"] == api.uid["pat"]
    assert wb["currentRevision"] == 1 and wb["description"] == "Quarterly" and sorted(wb["tags"]) == ["finance", "q1"]
    assert [(v["name"], v["kind"], v["position"]) for v in wb["views"]] == [("Sheet 1", "sheet", 0), ("Sheet 2", "sheet", 1), ("Overview", "dashboard", 2)]
    assert wb["viewCount"] == 3 and wb["revisions"] == 1 and wb["thumbnailUrl"].endswith("/thumbnail?rev=1")
    assert set(wb["capabilities"]) == set(__import__("chartlane.server.capabilities", fromlist=["x"]).WORKBOOK_CAPS)      # owner of an unlocked workbook
    assert api.as_("pat").get("%s/%d/content" % (W, wb["id"])).json() == wb_content("Q1")


def test_publish_permissions(api):
    pid = setup_sales(api)
    assert publish(api, "vic", pid).status_code == 403          # viewer
    assert publish(api, "erin", pid).status_code == 403         # explorer cannot publish
    assert publish(api, "carol", pid).status_code in (403, 404)  # creator without Write on the project
    assert publish(api, "lee", pid).status_code == 201          # creator with finance Write
    assert publish(api, "ada", pid, "ByAdmin").status_code == 201
    assert publish(api, "pat", 424242).status_code in (403, 404)


def test_publish_validation(api):
    pid = setup_sales(api)
    for bad in ([], "x", {"nosheets": 1}, {"sheets": []}):
        assert publish(api, "pat", pid, "Bad", content=bad).status_code == 422, bad
    assert publish(api, "pat", pid, "", content=wb_content()).status_code == 422
    assert publish(api, "pat", pid, "a/b\\c", content=wb_content()).status_code in (201, 422)


def test_duplicate_name_overwrite_rules(api):
    pid = setup_sales(api)
    first = publish(api, "pat", pid, "Q1").json()
    assert publish(api, "pat", pid, "Q1").status_code == 409
    again = publish(api, "pat", pid, "Q1", overwrite=True, content=wb_content("Q1", mark="line"), comment="v2")
    assert again.status_code in (200, 201) and again.json()["id"] == first["id"] and again.json()["currentRevision"] == 2
    # lee can neither see nor overwrite pat's workbook: the template only gives analysts access, and lee is not one
    assert publish(api, "lee", pid, "Q1", overwrite=True).status_code in (403, 404, 409)


def test_template_gives_analysts_access(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid).json()
    assert sorted(api.as_("erin").get("%s/%d" % (W, wb["id"])).json()["capabilities"]) == ["Filter", "Read"]
    assert api.as_("vic").get("%s/%d" % (W, wb["id"])).status_code == 200
    assert api.as_("carol").get("%s/%d" % (W, wb["id"])).status_code == 404     # not in the template, so not even visible


def test_content_save_creates_revisions_and_restore(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid, "Q1").json()
    pat = api.as_("pat")
    v2 = wb_content("Q1", mark="line")
    r = pat.put("%s/%d/content" % (W, wb["id"]), json={"content": v2, "comment": "line chart"})
    assert r.status_code == 200 and r.json()["currentRevision"] == 2
    v3 = copy.deepcopy(v2); v3["sheets"]["Sheet 3"] = v3["sheets"]["Sheet 1"]; v3["order"].append("Sheet 3")
    assert pat.put("%s/%d/content" % (W, wb["id"]), json={"content": v3}).json()["currentRevision"] == 3
    revs = pat.get("%s/%d/revisions" % (W, wb["id"])).json()
    assert [r["number"] for r in revs] == [3, 2, 1] and [r["current"] for r in revs] == [True, False, False]
    assert revs[1]["comment"] == "line chart" and revs[0]["publisherName"] and revs[2]["size"] > 0
    assert pat.get("%s/%d/content?revision=1" % (W, wb["id"])).json() == wb_content("Q1")
    assert pat.get("%s/%d/content" % (W, wb["id"])).json() == v3
    assert pat.get("%s/%d/content?revision=9" % (W, wb["id"])).status_code == 404
    det = pat.get("%s/%d" % (W, wb["id"])).json()
    assert det["viewCount"] == 4 and det["revisions"] == 3                         # views follow the current revision
    r = pat.post("%s/%d/revisions/1/restore" % (W, wb["id"]))
    assert r.status_code == 200 and r.json()["currentRevision"] == 4
    assert pat.get("%s/%d/content" % (W, wb["id"])).json() == wb_content("Q1")
    assert len(pat.get("%s/%d/revisions" % (W, wb["id"])).json()) == 4
    assert pat.post("%s/%d/revisions/99/restore" % (W, wb["id"])).status_code == 404


def test_saving_needs_write_and_reading_needs_read(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid).json()
    c = {"content": wb_content("Q1", mark="area")}
    assert api.as_("erin").put("%s/%d/content" % (W, wb["id"]), json=c).status_code == 403   # may read
    assert api.as_("carol").put("%s/%d/content" % (W, wb["id"]), json=c).status_code == 404   # may not even see
    assert api.as_("ada").put("%s/%d/content" % (W, wb["id"]), json=c).status_code == 200


def test_download_needs_exportxml(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid, "Q1").json()
    r = api.as_("pat").get("%s/%d/download" % (W, wb["id"]))
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"] and "Q1.chartlanewb.json" in r.headers["content-disposition"]
    assert r.json() == wb_content("Q1")
    assert api.as_("erin").get("%s/%d/download" % (W, wb["id"])).status_code == 403          # Read+Filter only
    assert api.as_("vic").get("%s/%d/download" % (W, wb["id"])).status_code == 403
    api.grant("workbooks", wb["id"], ("group", api.gid["analysts"], ["Read", "ExportXml"]), as_="pat")
    assert api.as_("erin").get("%s/%d/download?revision=1" % (W, wb["id"])).status_code == 200
    assert api.as_("vic").get("%s/%d/download" % (W, wb["id"])).status_code == 403          # viewer ceiling lacks ExportXml


def test_patch_rename_tags_owner(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid, "Q1").json()
    publish(api, "pat", pid, "Q2")
    pat = api.as_("pat")
    r = pat.patch("%s/%d" % (W, wb["id"]), json={"name": "Q1 final", "description": "d", "tags": ["a"]})
    assert r.status_code == 200 and r.json()["name"] == "Q1 final" and r.json()["tags"] == ["a"]
    assert pat.patch("%s/%d" % (W, wb["id"]), json={"name": "Q2"}).status_code == 409
    assert pat.patch("%s/%d" % (W, wb["id"]), json={"name": ""}).status_code == 422
    assert api.as_("erin").patch("%s/%d" % (W, wb["id"]), json={"name": "x"}).status_code == 403
    r = api.as_("ada").patch("%s/%d" % (W, wb["id"]), json={"ownerId": api.uid["lee"]})
    assert r.status_code == 200 and r.json()["ownerId"] == api.uid["lee"]
    assert api.as_("ada").patch("%s/%d" % (W, wb["id"]), json={"ownerId": api.uid["vic"]}).status_code == 422   # viewers cannot own content
    assert api.as_("ada").patch("%s/%d" % (W, wb["id"]), json={"ownerId": api.uid["uma"]}).status_code == 422
    assert pat.patch("%s/%d" % (W, wb["id"]), json={"ownerId": api.uid["pat"]}).status_code == 403            # pat no longer owns it, ChangePermissions gone


def test_move_between_projects(api):
    src = setup_sales(api)
    dst = api.project("Archive")
    wb = publish(api, "pat", src, "Q1").json()
    pat = api.as_("pat")
    assert pat.post("%s/%d/move" % (W, wb["id"]), json={"projectId": dst}).status_code in (403, 404)    # no Write on the target
    api.grant("projects", dst, ("group", api.gid["finance"], ["Read", "Write"]))
    r = pat.post("%s/%d/move" % (W, wb["id"]), json={"projectId": dst})
    assert r.status_code == 200 and r.json()["projectId"] == dst and r.json()["projectPath"] == "Archive"
    assert api.as_("erin").get("%s/%d" % (W, wb["id"])).status_code == 200                 # both customisable: own rules travel with it
    # name clash in the destination
    publish(api, "pat", src, "Q1")
    other = pat.get(W + "?projectId=%d" % src).json()["items"][0]
    assert pat.post("%s/%d/move" % (W, other["id"]), json={"projectId": dst}).status_code == 409
    assert api.as_("erin").post("%s/%d/move" % (W, wb["id"]), json={"projectId": src}).status_code == 403


def test_move_into_and_out_of_locked_projects(api):
    src = setup_sales(api)
    locked = api.project("Locked", mode="locked_to_project")
    api.grant("projects", locked, ("group", api.gid["finance"], ["Read", "Write"]))
    api.default_grant(locked, "workbooks", ("group", api.gid["finance"], ["Read"]))
    wb = publish(api, "pat", src, "Q1").json()
    assert api.as_("erin").get("%s/%d" % (W, wb["id"])).status_code == 200
    assert api.as_("pat").post("%s/%d/move" % (W, wb["id"]), json={"projectId": locked}).status_code == 200
    assert api.as_("erin").get("%s/%d" % (W, wb["id"])).status_code == 404                # template of the locked project now rules
    assert api.as_("lee").get("%s/%d" % (W, wb["id"])).status_code == 200
    # back out: the destination's default template replaces the rules
    assert api.as_("ada").post("%s/%d/move" % (W, wb["id"]), json={"projectId": src}).status_code == 200
    assert api.as_("erin").get("%s/%d" % (W, wb["id"])).status_code == 200                # Sales template (analysts) applies again


def test_publish_into_locked_project_uses_template(api):
    locked = api.project("Locked", mode="locked_to_project")
    api.grant("projects", locked, ("group", api.gid["finance"], ["Read", "Write"]))
    api.default_grant(locked, "workbooks", ("group", api.gid["analysts"], ["Read"]))
    wb = publish(api, "pat", locked, "L").json()
    assert "ChangePermissions" not in wb["capabilities"] and "Write" in wb["capabilities"]     # owner in a locked project
    assert api.as_("erin").get("%s/%d" % (W, wb["id"])).json()["capabilities"] == ["Read"]
    assert api.as_("pat").get("%s/%d/permissions" % (W, wb["id"])).json()["locked"] is True


def test_delete(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid).json()
    assert api.as_("erin").delete("%s/%d" % (W, wb["id"])).status_code == 403
    assert api.as_("pat").delete("%s/%d" % (W, wb["id"])).status_code in (200, 204)
    assert api.as_("pat").get("%s/%d" % (W, wb["id"])).status_code == 404
    assert api.as_("pat").get("%s/%d/content" % (W, wb["id"])).status_code == 404
    assert api.as_("ada").get(W).json()["total"] == 0


def test_thumbnail_is_svg_and_follows_read_permission(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid).json()
    r = api.as_("erin").get("%s/%d/thumbnail" % (W, wb["id"]))
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml") and r.text.lstrip().startswith("<svg")
    assert api.as_("erin").get("%s/%d/thumbnail" % (W, wb["id"])).text == r.text                      # deterministic
    assert api.as_("carol").get("%s/%d/thumbnail" % (W, wb["id"])).status_code == 404


def test_listing_filters_sorts_and_pages(api):
    pid = setup_sales(api)
    other = api.project("Other")
    api.grant("projects", other, ("group", api.gid["finance"], ["Read", "Write"]))
    for n in ["Beta", "alpha", "Gamma"]:
        publish(api, "pat", pid, n)
    publish(api, "pat", other, "Hidden from analysts")
    erin = api.as_("erin")
    got = erin.get(W).json()
    assert got["total"] == 3 and [i["name"] for i in got["items"]] == ["alpha", "Beta", "Gamma"]         # name sort, case-insensitive; only readable
    assert [i["name"] for i in erin.get(W + "?sort=name&limit=2").json()["items"]] == ["alpha", "Beta"]
    assert [i["name"] for i in erin.get(W + "?sort=name&limit=2&offset=2").json()["items"]] == ["Gamma"]
    assert erin.get(W + "?sort=name&limit=2").json()["total"] == 3
    assert [i["name"] for i in erin.get(W + "?q=bet").json()["items"]] == ["Beta"]
    assert [i["name"] for i in erin.get(W + "?projectId=%d" % other).json()["items"]] == []
    assert api.as_("pat").get(W + "?projectId=%d" % other).json()["total"] == 1
    assert erin.get(W + "?q=%25").json()["total"] == 0                                                   # LIKE wildcards are escaped
    newest = api.as_("pat").get(W + "?sort=updated").json()["items"][0]["name"]
    assert newest == "Hidden from analysts"
    item = erin.get(W).json()["items"][0]
    for k in ["id", "name", "description", "projectId", "projectPath", "ownerId", "ownerName", "updatedAt", "currentRevision", "tags", "viewCount", "favorite", "thumbnailUrl"]:
        assert k in item, k


def test_content_limit(api):
    pid = setup_sales(api)
    big = wb_content("Big")
    big["notes"] = "x" * (51 * 1024 * 1024)
    assert publish(api, "pat", pid, "Big", content=big).status_code == 413


def test_actions_are_logged(api):
    pid = setup_sales(api)
    wb = publish(api, "pat", pid).json()
    api.as_("pat").get("%s/%d/download" % (W, wb["id"]))
    log = api.as_("ada").get("/api/server/usage-log").json()
    actions = [(e["action"], e["itemType"], e["itemId"], e["userName"]) for e in log]
    assert ("publish", "workbook", wb["id"], "pat") in actions and ("download", "workbook", wb["id"], "pat") in actions
    assert api.as_("pat").get("/api/server/usage-log").status_code == 403
