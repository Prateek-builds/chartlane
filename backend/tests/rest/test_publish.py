# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from pathlib import Path

from tests.server.conftest import wb_content

SYN = Path(__file__).resolve().parents[3] / "demo" / "synthetic-tableau"


def mixed(payload, part_name, filename, data, payload_type="text/xml"):
    b = "BOUNDARY7e3a"
    out = b"--" + b.encode() + b"\r\nContent-Disposition: name=\"request_payload\"\r\nContent-Type: " + payload_type.encode() + b"\r\n\r\n" + payload.encode() + b"\r\n"
    out += b"--" + b.encode() + b"\r\nContent-Disposition: name=\"" + part_name.encode() + b"\"; filename=\"" + filename.encode() + b"\"\r\nContent-Type: application/octet-stream\r\n\r\n" + data + b"\r\n"
    out += b"--" + b.encode() + b"--\r\n"
    return out, {"Content-Type": "multipart/mixed; boundary=%s" % b}


def wb_xml(name, pid, extra=""):
    return '<tsRequest><workbook name="%s" showTabs="true"%s><project id="%s"/></workbook></tsRequest>' % (name, extra, pid)


def test_publish_chartlane_json_workbook(api, rest, source_site):
    body, h = mixed(wb_xml("Fresh", source_site["pid"]), "tableau_workbook", "fresh.chartlane.json", json.dumps(wb_content("Fresh")).encode())
    r = rest.as_("admin").post(rest.url("/workbooks"), content=body, headers=h)
    assert r.status_code == 201, r.text
    w = r.json()["workbook"]
    assert w["name"] == "Fresh" and w["project"]["id"] == str(source_site["pid"]) and w["id"]
    assert rest.as_("admin").get(rest.url("/workbooks/%s" % w["id"])).status_code == 200


def test_publish_conflict_and_overwrite(api, rest, source_site):
    admin = rest.as_("admin")
    body, h = mixed(wb_xml("W1", source_site["pid"]), "tableau_workbook", "w.chartlane.json", json.dumps(wb_content("W1")).encode())
    r = admin.post(rest.url("/workbooks"), content=body, headers=h)
    assert r.status_code == 409 and r.json()["error"]["code"] == "409006"
    r = admin.post(rest.url("/workbooks?overwrite=true"), content=body, headers=h)
    assert r.status_code == 200 and r.json()["workbook"]["id"] == str(source_site["W1"])


def test_publish_twb_is_imported(api, rest, source_site):
    data = (SYN / "postgres_join.twb").read_bytes()
    body, h = mixed(wb_xml("Imported", source_site["pid"]), "tableau_workbook", "postgres_join.twb", data)
    r = rest.as_("admin").post(rest.url("/workbooks"), content=body, headers=h)
    assert r.status_code == 201, r.text
    assert r.json()["importReport"]["status"] in ("green", "amber", "red")
    wid = r.json()["workbook"]["id"]
    content = api.as_("admin").get("/api/server/workbooks/%s/content" % wid)
    assert content.status_code == 200 and content.json()["sheets"]


def test_publish_permissions_and_bad_input(api, rest, source_site):
    body, h = mixed(wb_xml("Nope", source_site["pid"]), "tableau_workbook", "n.chartlane.json", json.dumps(wb_content("Nope")).encode())
    assert rest.as_("vic").post(rest.url("/workbooks"), content=body, headers=h).status_code in (403, 404)
    bad, h = mixed(wb_xml("Bad", source_site["pid"]), "tableau_workbook", "bad.exe", b"MZ")
    r = rest.as_("admin").post(rest.url("/workbooks"), content=bad, headers=h)
    assert r.status_code == 400 and r.json()["error"]["code"] == "400003"
    noproj, h = mixed('<tsRequest><workbook name="X"/></tsRequest>', "tableau_workbook", "x.chartlane.json", json.dumps(wb_content("X")).encode())
    assert rest.as_("admin").post(rest.url("/workbooks"), content=noproj, headers=h).json()["error"]["code"] == "400002"
    notmixed = rest.as_("admin").post(rest.url("/workbooks"), content=b"{}", headers={"Content-Type": "application/json"})
    assert notmixed.status_code == 400


def test_publish_datasource_from_tds(api, rest, source_site):
    data = (SYN / "shared_source.tds").read_bytes()
    xml = '<tsRequest><datasource name="Shared"><project id="%s"/></datasource></tsRequest>' % source_site["pid"]
    body, h = mixed(xml, "tableau_datasource", "shared_source.tds", data)
    r = rest.as_("admin").post(rest.url("/datasources"), content=body, headers=h)
    assert r.status_code == 201, r.text
    d = r.json()["datasource"]
    assert d["name"] == "Shared"
    assert rest.as_("admin").post(rest.url("/datasources"), content=body, headers=h).json()["error"]["code"] == "409007"
    got = api.as_("admin").get("/api/server/datasources/%s/content" % d["id"])
    assert got.status_code == 200 and got.json().get("name")


def test_publish_json_payload_part(api, rest, source_site):
    payload = json.dumps({"workbook": {"name": "JsonPayload", "project": {"id": str(source_site["pid"])}}})
    body, h = mixed(payload, "tableau_workbook", "j.chartlane.json", json.dumps(wb_content("J")).encode(), payload_type="application/json")
    r = rest.as_("admin").post(rest.url("/workbooks"), content=body, headers=h)
    assert r.status_code == 201 and r.json()["workbook"]["name"] == "JsonPayload"
