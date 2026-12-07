# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import io
import json
import re

from tests.rest.conftest import V
from tests.rest.test_publish import mixed
from tests.server.conftest import wb_content


def chunk_body(data):
    b = "CHUNKB0UND"
    out = b"--" + b.encode() + b"\r\nContent-Disposition: name=\"request_payload\"\r\nContent-Type: text/xml\r\n\r\n\r\n"
    out += b"--" + b.encode() + b"\r\nContent-Disposition: name=\"tableau_file\"; filename=\"chunk\"\r\nContent-Type: application/octet-stream\r\n\r\n" + data + b"\r\n"
    out += b"--" + b.encode() + b"--\r\n"
    return out, {"Content-Type": "multipart/mixed; boundary=%s" % b}


def test_chunked_upload_then_publish(api, rest, source_site):
    admin = rest.as_("admin")
    r = admin.post(rest.url("/fileUploads"))
    assert r.status_code == 201, r.text
    uid = r.json()["fileUpload"]["uploadSessionId"]
    assert re.fullmatch(r"[0-9a-f]{32}", uid) and r.json()["fileUpload"]["fileSize"] == "0"
    data = json.dumps(wb_content("Chunked")).encode()
    mid = len(data) // 2
    for part, total in ((data[:mid], mid), (data[mid:], len(data))):
        body, h = chunk_body(part)
        r = admin.put(rest.url("/fileUploads/%s" % uid), content=body, headers=h)
        assert r.status_code == 200, r.text
        assert r.json()["fileUpload"]["fileSize"] == str(total)
    xml = '<tsRequest><workbook name="Chunked"><project id="%s"/></workbook></tsRequest>' % source_site["pid"]
    r = admin.post(rest.url("/workbooks?uploadSessionId=%s&overwrite=false" % uid), content=xml, headers={"Content-Type": "application/xml"})
    assert r.status_code == 201, r.text
    assert r.json()["workbook"]["name"] == "Chunked"
    again = admin.post(rest.url("/workbooks?uploadSessionId=%s" % uid), content=xml, headers={"Content-Type": "application/xml"})
    assert again.status_code == 404                                   # consumed


def test_upload_sessions_are_private_and_safe(api, rest, source_site):
    uid = rest.as_("admin").post(rest.url("/fileUploads")).json()["fileUpload"]["uploadSessionId"]
    body, h = chunk_body(b"abc")
    assert rest.as_("ada").put(rest.url("/fileUploads/%s" % uid), content=body, headers=h).status_code == 404
    assert rest.as_("admin").put(rest.url("/fileUploads/../../etc"), content=body, headers=h).status_code in (404, 405)
    assert rest.as_("admin").put(rest.url("/fileUploads/%s" % ("0" * 32)), content=body, headers=h).status_code == 404
    assert rest.as_("admin").delete(rest.url("/fileUploads/%s" % uid)).status_code == 204
    assert rest.as_("admin").put(rest.url("/fileUploads/%s" % uid), content=body, headers=h).status_code == 404


def test_switch_site_and_sessions(api, rest, source_site):
    from chartlane.server import models as m
    with api.factory() as db:
        other = m.Site(name="Other", content_url="other")
        db.add(other)
        db.flush()
        db.add(m.SiteUser(site_id=other.id, user_id=api.uid["ada"], site_role="SiteAdministratorCreator"))
        db.commit()
    ada = rest.as_("ada")
    cur = ada.get(V + "/sessions/current").json()["session"]
    assert cur["site"]["contentUrl"] == "default" and cur["user"]["name"] == "ada" and cur["id"]
    sites = ada.get(V + "/sites").json()
    assert {s["contentUrl"] for s in sites["sites"]["site"]} == {"default", "other"}
    r = ada.post(V + "/auth/switchSite", json={"site": {"contentUrl": "other"}})
    assert r.status_code == 200, r.text
    cr = r.json()["credentials"]
    assert cr["site"]["contentUrl"] == "other"
    from fastapi.testclient import TestClient
    c = TestClient(api.app, headers={"X-Tableau-Auth": cr["token"], "Accept": "application/json"})
    assert c.get(V + "/sessions/current").json()["session"]["site"]["contentUrl"] == "other"
    assert ada.get(V + "/sessions/current").status_code == 401         # old token revoked
    assert rest.as_("erin").post(V + "/auth/switchSite", json={"site": {"contentUrl": "other"}}).status_code == 404
    assert c.delete(V + "/sessions/current").status_code == 204
    assert c.get(V + "/sessions/current").status_code == 401
    assert rest.as_("erin").get("%s/sites/%s" % (V, 9999)).status_code == 404


def csv_body(text):
    return mixed("", "tableau_user_import", "users.csv", text.encode())


def test_users_import(api, rest, source_site):
    text = ("username,password,display name,license level,admin level,publishing,email\n"
            "new1,pass12345,New One,Creator,Site,yes,n1@example.org\n"
            "new2,,New Two,Explorer,None,yes,n2@example.org\n"
            "erin,,Erin Changed,Viewer,None,no,erin@example.org\n"
            "bad1,pw123456,Bad,Wizard,None,no,b@example.org\n")
    body, h = csv_body(text)
    assert rest.as_("erin").post(rest.url("/users/import"), content=body, headers=h).status_code == 403
    r = rest.as_("ada").post(rest.url("/users/import"), content=body, headers=h)
    assert r.status_code == 200, r.text
    res = r.json()["importResult"]
    assert (res["added"], res["updated"], res["failed"]) == ("2", "1", "1")
    assert res["failures"]["failure"][0]["username"] == "bad1" and res["failures"]["failure"][0]["line"] == "5"
    users = {u["name"]: u for u in rest.as_("ada").get(rest.url("/users?pageSize=100")).json()["users"]["user"]}
    assert users["new1"]["siteRole"] == "SiteAdministratorCreator" and users["new2"]["siteRole"] == "ExplorerCanPublish"
    assert users["erin"]["siteRole"] == "Viewer" and users["erin"]["fullName"] == "Erin Changed"
    from fastapi.testclient import TestClient
    assert TestClient(api.app).post(V + "/auth/signin", json={"credentials": {"name": "new1", "password": "pass12345", "site": {"contentUrl": ""}}}).status_code == 200


def test_download_content_and_revisions(api, rest, source_site):
    admin = rest.as_("admin")
    r = admin.get(rest.url("/workbooks/%s/content" % source_site["W1"]))
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"] and "W1" in r.headers["content-disposition"]
    assert json.loads(r.content)["sheets"]
    d = admin.get(rest.url("/datasources/%s/content" % source_site["DS"]))
    assert d.status_code == 200 and json.loads(d.content)["name"] == "DS"
    body, h = mixed('<tsRequest><workbook name="W1"><project id="%s"/></workbook></tsRequest>' % source_site["pid"], "tableau_workbook", "w.chartlane.json",
                    json.dumps(wb_content("W1", sheets=("Only",))).encode())
    assert admin.post(rest.url("/workbooks?overwrite=true"), content=body, headers=h).status_code == 200
    revs = admin.get(rest.url("/workbooks/%s/revisions" % source_site["W1"])).json()
    items = revs["revisions"]["revision"]
    assert [i["revisionNumber"] for i in items] == ["2", "1"] and items[0]["current"] is True and items[0]["publisher"]["name"] == "admin"
    assert revs["pagination"]["totalAvailable"] == "2"
    old = admin.get(rest.url("/workbooks/%s/revisions/1/content" % source_site["W1"]))
    assert old.status_code == 200 and len(json.loads(old.content)["sheets"]) == 2
    new = admin.get(rest.url("/workbooks/%s/content?revision=2" % source_site["W1"]))
    assert list(json.loads(new.content)["sheets"]) == ["Only"]
    assert admin.get(rest.url("/workbooks/%s/revisions/9/content" % source_site["W1"])).status_code == 404
    assert admin.get(rest.url("/datasources/%s/revisions" % source_site["DS"])).json()["revisions"]["revision"][0]["revisionNumber"] == "1"


def test_download_needs_permission(api, rest, source_site):
    assert rest.as_("erin").get(rest.url("/workbooks/%s/content" % source_site["W2"])).status_code == 404
    assert rest.as_("erin").get(rest.url("/workbooks/%s/revisions" % source_site["W2"])).status_code == 404


def test_view_export(api, rest, source_site, monkeypatch):
    from chartlane.jobs import exports
    seen = []

    def fake(db, cur, workbook_id, view, fmt):
        seen.append((workbook_id, view, fmt, cur.user.id))
        return "x.%s" % fmt, {"png": "image/png", "pdf": "application/pdf", "csv": "text/csv", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}[fmt], b"BYTES-" + fmt.encode()

    monkeypatch.setattr(exports, "export_view", fake)
    erin = rest.as_("erin")
    vid = erin.get(rest.url("/workbooks/%s/views" % source_site["W1"])).json()["views"]["view"][0]["id"]
    img = erin.get(rest.url("/views/%s/image?resolution=high&vf_Region=East" % vid))
    assert img.status_code == 200 and img.headers["content-type"] == "image/png" and img.content == b"BYTES-png"
    assert erin.get(rest.url("/views/%s/pdf" % vid)).content == b"BYTES-pdf"
    data = erin.get(rest.url("/views/%s/data" % vid))
    assert data.headers["content-type"].startswith("text/csv") and "attachment" in data.headers["content-disposition"]
    assert erin.get(rest.url("/views/%s/crosstab/excel" % vid)).content == b"BYTES-xlsx"
    assert [s[:3] for s in seen] == [(source_site["W1"], "Sheet 1", "png"), (source_site["W1"], "Sheet 1", "pdf"), (source_site["W1"], "Sheet 1", "csv"), (source_site["W1"], "Sheet 1", "xlsx")]
    assert seen[0][3] == api.uid["erin"]
    hidden = rest.as_("admin").get(rest.url("/workbooks/%s/views" % source_site["W2"])).json()["views"]["view"][0]["id"]
    assert erin.get(rest.url("/views/%s/image" % hidden)).status_code == 404
    assert erin.get(rest.url("/views/999999/pdf")).json()["error"]["code"] == "404007"


def test_view_export_service_errors(api, rest, source_site, monkeypatch):
    from chartlane.jobs import exports
    from chartlane.server.errors import BadInput, Forbidden

    def boom(db, cur, workbook_id, view, fmt):
        raise {"png": Forbidden("no ExportImage"), "csv": BadInput("only sheets"), "pdf": exports.Busy("busy"), "xlsx": exports.BadGateway("renderer down")}[fmt]

    monkeypatch.setattr(exports, "export_view", boom)
    erin = rest.as_("erin")
    vid = erin.get(rest.url("/workbooks/%s/views" % source_site["W1"])).json()["views"]["view"][0]["id"]
    assert erin.get(rest.url("/views/%s/image" % vid)).status_code == 403
    assert erin.get(rest.url("/views/%s/data" % vid)).status_code == 400
    busy = erin.get(rest.url("/views/%s/pdf" % vid))
    assert busy.status_code == 503 and busy.headers.get("retry-after")
    assert erin.get(rest.url("/views/%s/crosstab/excel" % vid)).status_code == 502
