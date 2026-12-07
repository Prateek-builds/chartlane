# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Save a copy of a workbook or data source (checklist S11;."""
from .conftest import wb_content

S = "/api/server"


def setup(api):
    pid = api.project("Sales"); other = api.project("Archive")
    api.grant("projects", pid, ("group", api.gid["finance"], ["Read", "Write"]))
    api.grant("projects", other, ("user", api.uid["pat"], ["Read", "Write"]))
    api.default_grant(pid, "workbooks", ("group", api.gid["analysts"], ["Read", "ExportXml"]))
    wb = api.as_("pat").post(S + "/workbooks/publish", json={"name": "Q1", "projectId": pid, "content": wb_content("Q1"), "tags": ["finance"], "description": "Quarterly"}).json()
    return pid, other, wb


def test_copy_into_the_same_project_gets_a_free_name(api):
    pid, other, wb = setup(api)
    r = api.as_("pat").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={})
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["id"] != wb["id"] and c["name"] == "Q1 (copy)" and c["projectId"] == pid and c["ownerId"] == api.uid["pat"]
    assert c["tags"] == ["finance"] and c["description"] == "Quarterly" and c["currentRevision"] == 1
    assert api.as_("pat").get("%s/workbooks/%d/content" % (S, c["id"])).json() == wb_content("Q1")
    again = api.as_("pat").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={}).json()
    assert again["name"] == "Q1 (copy 2)"


def test_copy_to_another_project_with_a_name_and_its_own_permissions(api):
    pid, other, wb = setup(api)
    r = api.as_("pat").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={"name": "Q1 archived", "projectId": other})
    assert r.status_code == 201 and r.json()["projectId"] == other and r.json()["name"] == "Q1 archived"
    assert api.as_("erin").get("%s/workbooks/%d" % (S, r.json()["id"])).status_code == 404              # the new project's template, not the source's rules
    assert api.as_("pat").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={"name": "Q1 archived", "projectId": other}).status_code == 409   # explicit names never get suffixes


def test_copy_needs_download_right_and_publish_right(api):
    pid, other, wb = setup(api)
    assert api.as_("vic").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={}).status_code in (403, 404)    # viewer: no ExportXml / cannot publish
    assert api.as_("erin").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={"projectId": pid}).status_code == 403   # explorer cannot publish
    assert api.as_("pat").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={"projectId": api.project("Closed")}).status_code in (403, 404)
    assert api.as_("lee").post("%s/workbooks/%d/copy" % (S, wb["id"]), json={}).status_code == 404            # cannot see the source
    assert api.anon().post("%s/workbooks/%d/copy" % (S, wb["id"]), json={}).status_code == 401


def test_copy_a_datasource_and_log_it(api):
    pid, other, wb = setup(api)
    ds = api.as_("pat").post(S + "/datasources/publish", json={"name": "DS", "projectId": pid, "content": {"name": "DS", "kind": "duckdb"}}).json()
    r = api.as_("pat").post("%s/datasources/%d/copy" % (S, ds["id"]), json={})
    assert r.status_code == 201 and r.json()["name"] == "DS (copy)" and r.json()["certified"] is False
    log = api.as_("ada").get(S + "/usage-log?action=publish").json()
    assert any(e["detail"].get("name") == "DS (copy)" for e in log)
