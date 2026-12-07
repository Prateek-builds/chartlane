# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
def test_workbook_update_move_delete(api, rest, source_site):
    admin, erin = rest.as_("admin"), rest.as_("erin")
    other = api.project("Other")
    wid = source_site["W1"]
    r = admin.put(rest.url("/workbooks/%s" % wid), json={"workbook": {"name": "W1 renamed", "showTabs": False, "description": "hi"}})
    assert r.status_code == 200, r.text
    w = r.json()["workbook"]
    assert w["name"] == "W1 renamed" and w["showTabs"] is False and w["description"] == "hi"
    r = admin.put(rest.url("/workbooks/%s" % wid), json={"workbook": {"project": {"id": str(other)}}})
    assert r.status_code == 200 and r.json()["workbook"]["project"]["id"] == str(other)
    assert admin.put(rest.url("/workbooks/%s" % wid), json={"workbook": {"name": "W2"}}).status_code in (200, 409)
    assert erin.put(rest.url("/workbooks/%s" % source_site["W3"]), json={"workbook": {"name": "x"}}).status_code == 404
    assert admin.delete(rest.url("/workbooks/%s" % wid)).status_code == 204
    assert admin.get(rest.url("/workbooks/%s" % wid)).status_code == 404
    assert admin.delete(rest.url("/workbooks/%s" % wid)).status_code == 404


def test_viewer_cannot_change_or_delete(api, rest, source_site):
    vic = rest.as_("vic")
    api.grant("workbooks", source_site["W1"], ("user", api.uid["vic"], ["Read"]))
    assert vic.put(rest.url("/workbooks/%s" % source_site["W1"]), json={"workbook": {"name": "no"}}).status_code in (403, 404)
    assert vic.delete(rest.url("/workbooks/%s" % source_site["W1"])).status_code in (403, 404)


def test_datasource_certify_update_delete(api, rest, source_site):
    admin = rest.as_("admin")
    r = admin.put(rest.url("/datasources/%s" % source_site["DS"]), json={"datasource": {"isCertified": True, "certificationNote": "ok", "name": "DS2"}})
    assert r.status_code == 200, r.text
    d = r.json()["datasource"]
    assert d["isCertified"] is True and d["certificationNote"] == "ok" and d["name"] == "DS2"
    assert admin.delete(rest.url("/datasources/%s" % source_site["DS"])).status_code == 204
    assert admin.get(rest.url("/datasources/%s" % source_site["DS"])).status_code == 404


def test_tags(api, rest, source_site):
    admin = rest.as_("admin")
    wid = source_site["W1"]
    r = admin.put(rest.url("/workbooks/%s/tags" % wid), json={"tags": {"tag": [{"label": "a"}, {"label": "b"}]}})
    assert r.status_code == 200 and {t["label"] for t in r.json()["tags"]["tag"]} == {"a", "b"}
    r = admin.put(rest.url("/workbooks/%s/tags" % wid), json={"tags": {"tag": [{"label": "c"}]}})
    assert {t["label"] for t in r.json()["tags"]["tag"]} == {"a", "b", "c"}
    assert admin.delete(rest.url("/workbooks/%s/tags/b" % wid)).status_code == 204
    wb = admin.get(rest.url("/workbooks/%s" % wid)).json()["workbook"]
    assert {t["label"] for t in wb["tags"]["tag"]} == {"a", "c"}
    d = admin.put(rest.url("/datasources/%s/tags" % source_site["DS"]), json={"tags": {"tag": {"label": "z"}}})
    assert d.status_code == 200 and [t["label"] for t in d.json()["tags"]["tag"]] == ["z"]


def caps(body):
    return {(next(k for k in g if k in ("user", "group")), g[next(k for k in g if k in ("user", "group"))]["id"], c["name"], c["mode"])
            for g in body["permissions"]["granteeCapabilities"] for c in g["capabilities"]["capability"]}


def test_permissions_add_and_delete(api, rest, source_site):
    admin = rest.as_("admin")
    wid, vic = source_site["W1"], str(api.uid["vic"])
    url = rest.url("/workbooks/%s/permissions" % wid)
    body = {"permissions": {"granteeCapabilities": [{"user": {"id": vic}, "capabilities": {"capability": [{"name": "Read", "mode": "Allow"}, {"name": "Filter", "mode": "Allow"}]}}]}}
    r = admin.put(url, json=body)
    assert r.status_code == 200, r.text
    assert {("user", vic, "Read", "Allow"), ("user", vic, "Filter", "Allow")} <= caps(admin.get(url).json())
    # adding another capability keeps the others
    admin.put(url, json={"permissions": {"granteeCapabilities": [{"user": {"id": vic}, "capabilities": {"capability": {"name": "Write", "mode": "Deny"}}}]}})
    got = caps(admin.get(url).json())
    assert {("user", vic, "Read", "Allow"), ("user", vic, "Write", "Deny")} <= got
    assert rest.as_("vic").get(rest.url("/workbooks/%s" % wid)).status_code == 200
    assert admin.delete("%s/users/%s/Filter/Allow" % (url, vic)).status_code == 204
    got = caps(admin.get(url).json())
    assert ("user", vic, "Filter", "Allow") not in got and ("user", vic, "Read", "Allow") in got
    assert admin.delete("%s/users/%s/Filter/Allow" % (url, vic)).status_code == 404
    assert admin.put(url, json={"permissions": {"granteeCapabilities": [{"user": {"id": vic}, "capabilities": {"capability": [{"name": "Fly", "mode": "Allow"}]}}]}}).json()["error"]["code"] == "400003"
    assert rest.as_("vic").put(url, json=body).status_code in (403, 404)


def test_group_permissions_on_project(api, rest, source_site):
    admin = rest.as_("admin")
    gid = str(api.gid["analysts"])
    url = rest.url("/projects/%s/permissions" % source_site["pid"])
    r = admin.put(url, json={"permissions": {"granteeCapabilities": [{"group": {"id": gid}, "capabilities": {"capability": [{"name": "Read", "mode": "Allow"}]}}]}})
    assert r.status_code == 200, r.text
    assert ("group", gid, "Read", "Allow") in caps(admin.get(url).json())
    assert admin.delete("%s/groups/%s/Read/Allow" % (url, gid)).status_code == 204
