# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from tests.rest.conftest import V


def signin(client, **cred):
    return client.post(V + "/auth/signin", json={"credentials": dict(cred, site={"contentUrl": ""})})


def test_password_signin_and_signout(api):
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    r = signin(c, name="carol", password="pw")
    assert r.status_code == 200
    cr = r.json()["credentials"]
    assert cr["user"]["id"] == str(api.uid["carol"]) and cr["site"]["id"] == str(api.site_id) and cr["site"]["contentUrl"] == "default" and cr["token"]
    h = {"X-Tableau-Auth": cr["token"]}
    assert c.get("%s/sites/%s/projects" % (V, api.site_id), headers=h).status_code == 200
    assert c.post(V + "/auth/signout", headers=h).status_code == 204
    assert c.get("%s/sites/%s/projects" % (V, api.site_id), headers=h).status_code == 401


def test_failures_look_the_same(api):
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    a = signin(c, name="carol", password="wrong")
    b = signin(c, name="nobody", password="pw")
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json() and a.json()["error"]["code"] == "401001"
    assert signin(c, name="carol", password="pw").status_code == 200
    assert c.post(V + "/auth/signin", json={"credentials": {"name": "carol", "password": "pw", "site": {"contentUrl": "nosuchsite"}}}).status_code == 401
    assert c.post(V + "/auth/signin", json={}).status_code in (400, 401)


def test_missing_or_bad_token_is_401(api):
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    p = "%s/sites/%s/workbooks" % (V, api.site_id)
    assert c.get(p).status_code == 401 and c.get(p).json()["error"]["code"] == "401002"
    assert c.get(p, headers={"X-Tableau-Auth": "junk"}).status_code == 401


def test_serverinfo_needs_no_auth(api):
    from fastapi.testclient import TestClient
    r = TestClient(api.app).get(V + "/serverinfo")
    assert r.status_code == 200 and r.json()["serverInfo"]["restApiVersion"]


def test_pat_lifecycle(api, rest):
    from fastapi.testclient import TestClient
    carol = rest.as_("carol")
    base = rest.url("/users/%s/personalAccessTokens" % api.uid["carol"])
    r = carol.post(base, json={"personalAccessToken": {"name": "ci"}})
    assert r.status_code == 201
    secret = r.json()["personalAccessToken"]["secret"]
    assert secret and r.json()["personalAccessToken"]["name"] == "ci"
    listed = carol.get(base).json()["personalAccessTokens"]["personalAccessToken"]
    assert [t["name"] for t in listed] == ["ci"] and "secret" not in listed[0]
    anon = TestClient(api.app)
    ok = signin(anon, personalAccessTokenName="ci", personalAccessTokenSecret=secret)
    assert ok.status_code == 200 and ok.json()["credentials"]["user"]["id"] == str(api.uid["carol"])
    assert signin(anon, personalAccessTokenName="ci", personalAccessTokenSecret="nope").status_code == 401
    assert carol.post(base, json={"personalAccessToken": {"name": "ci"}}).status_code == 409
    assert carol.delete(base + "/ci").status_code == 204
    assert signin(anon, personalAccessTokenName="ci", personalAccessTokenSecret=secret).status_code == 401


def test_pat_only_self_or_admin(api, rest):
    erin = rest.as_("erin")
    base = rest.url("/users/%s/personalAccessTokens" % api.uid["carol"])
    assert erin.post(base, json={"personalAccessToken": {"name": "x"}}).status_code == 403
    assert rest.as_("ada").post(base, json={"personalAccessToken": {"name": "x"}}).status_code == 201


def test_pat_secret_is_stored_hashed(api, rest):
    from chartlane.rest.auth import PersonalAccessToken
    r = rest.as_("carol").post(rest.url("/users/%s/personalAccessTokens" % api.uid["carol"]), json={"personalAccessToken": {"name": "h"}})
    secret = r.json()["personalAccessToken"]["secret"]
    with api.factory() as db:
        row = db.query(PersonalAccessToken).one()
        assert row.secret_hash and secret not in row.secret_hash


def test_signout_with_an_empty_xml_body_like_tableau_server_client(api):
    """TSC sends sign-out with Content-Type application/xml and NO body: that must not be 'malformed XML'."""
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    tok = signin(c, name="carol", password="pw").json()["credentials"]["token"]
    r = c.post(V + "/auth/signout", content=b"", headers={"X-Tableau-Auth": tok, "Content-Type": "application/xml; charset=utf-8", "Accept": "application/xml"})
    assert r.status_code == 204, r.text
    assert c.get("%s/sites/%s/projects" % (V, api.site_id), headers={"X-Tableau-Auth": tok}).status_code == 401
