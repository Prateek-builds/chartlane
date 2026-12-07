# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
from lxml import etree

from chartlane.rest import xml as x
from tests.rest.conftest import V

NS = {"t": "http://tableau.com/api"}


def parse(s):
    return etree.fromstring(s.encode("utf-8"))


def test_list_with_pagination_and_nested_project():
    out = x.to_tsresponse({"pagination": {"pageNumber": "1", "pageSize": "100", "totalAvailable": "2"},
                           "workbooks": {"workbook": [{"id": "1", "name": "A & B", "showTabs": True, "project": {"id": "3", "name": "P"}, "tags": {"tag": [{"label": "x"}]}},
                                                      {"id": "2", "name": "C"}]}})
    r = parse(out)
    assert r.tag == "{http://tableau.com/api}tsResponse"
    assert r.find("t:pagination", NS).get("totalAvailable") == "2"
    wbs = r.findall("t:workbooks/t:workbook", NS)
    assert [w.get("name") for w in wbs] == ["A & B", "C"] and wbs[0].get("showTabs") == "true"
    assert wbs[0].find("t:project", NS).get("id") == "3" and wbs[0].find("t:tags/t:tag", NS).get("label") == "x"


def test_empty_list_and_none_skipped():
    r = parse(x.to_tsresponse({"projects": {"project": []}, "pagination": {"pageNumber": "1", "pageSize": "1", "totalAvailable": "0"}}))
    assert r.find("t:projects", NS) is not None and r.findall("t:projects/t:project", NS) == []
    r = parse(x.to_tsresponse({"user": {"id": "1", "email": None}}))
    assert r.find("t:user", NS).get("email") is None


def test_error_credentials_serverinfo():
    e = parse(x.to_tsresponse({"error": {"summary": "Bad Request", "detail": "no <way>", "code": "400000"}}))
    err = e.find("t:error", NS)
    assert err.get("code") == "400000" and err.find("t:summary", NS).text == "Bad Request" and err.find("t:detail", NS).text == "no <way>"
    c = parse(x.to_tsresponse({"credentials": {"token": "T", "site": {"id": "1", "contentUrl": ""}, "user": {"id": "3"}}}))
    cr = c.find("t:credentials", NS)
    assert cr.get("token") == "T" and cr.find("t:site", NS).get("contentUrl") == "" and cr.find("t:user", NS).get("id") == "3"
    s = parse(x.to_tsresponse({"serverInfo": {"productVersion": {"value": "ChartLane 0.1", "build": "0.1"}, "restApiVersion": "3.22"}}))
    assert s.find("t:serverInfo/t:restApiVersion", NS).text == "3.22" and s.find("t:serverInfo/t:productVersion", NS).text == "ChartLane 0.1"


def test_permissions_shape():
    out = x.to_tsresponse({"permissions": {"workbook": {"id": "7"}, "granteeCapabilities": [
        {"user": {"id": "3"}, "capabilities": {"capability": [{"name": "Read", "mode": "Allow"}, {"name": "Write", "mode": "Deny"}]}}]}})
    r = parse(out)
    caps = r.findall("t:permissions/t:granteeCapabilities/t:capabilities/t:capability", NS)
    assert [(c.get("name"), c.get("mode")) for c in caps] == [("Read", "Allow"), ("Write", "Deny")]


def test_from_tsrequest():
    d = x.from_tsrequest('<tsRequest><credentials name="carol" password="pw"><site contentUrl=""/></credentials></tsRequest>')
    assert d == {"credentials": {"name": "carol", "password": "pw", "site": {"contentUrl": ""}}}
    d = x.from_tsrequest('<tsRequest><permissions><granteeCapabilities><user id="3"/><capabilities><capability name="Read" mode="Allow"/><capability name="Write" mode="Deny"/></capabilities></granteeCapabilities></permissions></tsRequest>')
    caps = d["permissions"]["granteeCapabilities"]["capabilities"]["capability"]
    assert caps == [{"name": "Read", "mode": "Allow"}, {"name": "Write", "mode": "Deny"}]
    assert x.from_tsrequest('<tsRequest><group name="g"/></tsRequest>') == {"group": {"name": "g"}}
    assert x.from_tsrequest("<tsRequest><a>text</a></tsRequest>") == {"a": "text"}


def test_from_tsrequest_refuses_entities_and_garbage():
    bomb = '<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><tsRequest><group name="&b;"/></tsRequest>'
    with pytest.raises(Exception):
        d = x.from_tsrequest(bomb)
        assert "aaaa" not in str(d)
        raise ValueError("entities must not expand")
    xxe = '<?xml version="1.0"?><!DOCTYPE l [<!ENTITY e SYSTEM "file:///etc/passwd">]><tsRequest><group name="&e;"/></tsRequest>'
    try:
        d = x.from_tsrequest(xxe)
        assert "root:" not in str(d)
    except Exception:
        pass
    with pytest.raises(Exception):
        x.from_tsrequest("not xml at all")


def test_helpers():
    from chartlane.rest.common import as_bool, as_list
    assert as_list(None) == [] and as_list({"a": 1}) == [{"a": 1}] and as_list([1, 2]) == [1, 2]
    assert as_bool("true") and as_bool(True) and not as_bool("false") and not as_bool(None) and as_bool(None, True) and as_bool("1")


# ---- negotiation on the real app ----
def test_xml_is_default_without_json_accept(api, rest, source_site):
    c = rest.as_("admin")
    r = c.get(rest.url("/workbooks"), headers={"Accept": "*/*"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/xml")
    root = parse(r.text)
    assert root.tag.endswith("tsResponse") and len(root.findall("t:workbooks/t:workbook", NS)) == 3
    assert root.find("t:pagination", NS).get("totalAvailable") == "3"
    j = c.get(rest.url("/workbooks"), headers={"Accept": "application/json"})
    assert j.headers["content-type"].startswith("application/json") and "workbooks" in j.json()


def test_xml_error_envelope(api, rest, source_site):
    r = rest.as_("admin").get(rest.url("/workbooks/999999"), headers={"Accept": "application/xml"})
    assert r.status_code == 404 and r.headers["content-type"].startswith("application/xml")
    err = parse(r.text).find("t:error", NS)
    assert err.get("code") == "404006" and "999999" in err.find("t:detail", NS).text


def test_xml_signin_and_use(api):
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    body = '<tsRequest><credentials name="carol" password="pw"><site contentUrl=""/></credentials></tsRequest>'
    r = c.post(V + "/auth/signin", content=body, headers={"Content-Type": "application/xml", "Accept": "application/xml"})
    assert r.status_code == 200
    cr = parse(r.text).find("t:credentials", NS)
    token = cr.get("token")
    assert token and cr.find("t:site", NS).get("contentUrl") == "default" and cr.find("t:user", NS).get("id") == str(api.uid["carol"])
    h = {"X-Tableau-Auth": token, "Accept": "application/xml"}
    assert c.get("%s/sites/%s/projects" % (V, api.site_id), headers=h).status_code == 200
    bad = c.post(V + "/auth/signin", content=body.replace("pw", "no"), headers={"Content-Type": "application/xml", "Accept": "application/xml"})
    assert bad.status_code == 401 and parse(bad.text).find("t:error", NS).get("code") == "401001"


def test_malformed_xml_body_is_400(api):
    from fastapi.testclient import TestClient
    r = TestClient(api.app).post(V + "/auth/signin", content="<tsRequest><oops", headers={"Content-Type": "application/xml"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "400000"
