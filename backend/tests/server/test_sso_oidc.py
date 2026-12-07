# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""OpenID Connect sign-in (authorization code + PKCE) against a fake provider."""
import urllib.parse

import pytest
from fastapi.testclient import TestClient

from chartlane.server import models as m

from .conftest import Api  # noqa: F401
from .sso_fakes import FakeOidcIdP

BASE = "https://chartlane.example.org"
CALLBACK = BASE + "/api/server/auth/sso/oidc/callback"


@pytest.fixture
def idp():
    p = FakeOidcIdP()
    yield p
    p.close()


def configure(api, idp, enabled=True, **extra):
    cfg = dict({"publicUrl": BASE, "discoveryUrl": idp.discovery, "clientId": idp.CLIENT_ID, "clientSecret": idp.CLIENT_SECRET}, **extra)
    r = api.as_("admin").put("/api/server/admin/sso/oidc", json={"enabled": enabled, "config": cfg})
    assert r.status_code == 200, r.text


def browser(api):
    return TestClient(api.app)


def start(c, nxt="/server#/data", site="default"):
    r = c.get("/api/server/auth/sso/oidc/login", params={"site": site, "next": nxt}, follow_redirects=False)
    assert r.status_code == 302, r.text
    return r.headers["location"]


def callback(c, idp, location, claims=None, **override):
    idp.overrides = override
    q = idp.approve(location, claims)
    return c.get("/api/server/auth/sso/oidc/callback", params=q, follow_redirects=False)


def sso_error(r):
    assert r.status_code == 303, (r.status_code, r.text)
    frag = urllib.parse.urlparse(r.headers["location"]).fragment
    assert "chartlane_session" not in r.headers.get("set-cookie", "")
    return urllib.parse.parse_qs(urllib.parse.urlparse(frag).query)["sso_error"][0]


def login(api, idp, claims=None, **override):
    c = browser(api)
    return c, callback(c, idp, start(c), claims, **override)


def names(api, name="ann"):
    with api.factory() as db:
        u = db.query(m.User).filter_by(username=name).one()
        return sorted((g.name, g.domain, g.source) for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == u.id))


def test_authorize_url_uses_code_flow_with_pkce_s256(api, idp):
    configure(api, idp, scopes="openid profile email groups")
    loc = start(browser(api))
    assert loc.startswith(idp.issuer + "/authorize?")
    q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(loc).query).items()}
    assert q["response_type"] == "code" and q["client_id"] == idp.CLIENT_ID and q["redirect_uri"] == CALLBACK
    assert q["code_challenge_method"] == "S256" and len(q["code_challenge"]) >= 43 and q["nonce"] and q["state"]
    assert set(q["scope"].split()) == {"openid", "profile", "email", "groups"}
    assert "code_verifier" not in q and idp.CLIENT_SECRET not in loc


def test_authorization_code_sign_in_creates_user_and_groups(api, idp):
    configure(api, idp)
    c, r = login(api, idp)
    assert r.status_code == 303 and r.headers["location"] == "/server#/data"
    assert "chartlane_session" in r.headers["set-cookie"] and "HttpOnly" in r.headers["set-cookie"]
    body = c.get("/api/server/auth/me").json()
    assert body["user"]["username"] == "ann" and body["user"]["displayName"] == "Ann Archer" and body["user"]["email"] == "ann@example.org"
    assert body["siteRole"] == "Viewer" and {"finance", "analysts"} <= set(body["groups"])
    assert names(api) == [("analysts", "ldap", "oidc"), ("finance", "ldap", "oidc")]
    with api.factory() as db:
        assert db.query(m.User).filter_by(username="ann").one().auth_source == "oidc"
    tok = idp.log[-1]
    assert tok["grant_type"] == "authorization_code" and tok["redirect_uri"] == CALLBACK and tok["code_verifier"]


def test_claim_mapping_domain_role_and_group_sync(api, idp):
    configure(api, idp, usernameClaim="email", groupsClaim="roles", nameClaim="given_name", emailClaim="mail", domain="corp", defaultRole="Explorer")
    login(api, idp, {"email": "ann@example.org", "roles": ["bi-users"], "given_name": "Ann", "mail": "a@corp"})
    with api.factory() as db:
        u = db.query(m.User).filter_by(username="ann@example.org").one()
        assert (u.domain, u.display_name, u.email) == ("corp", "Ann", "a@corp")
        assert db.query(m.SiteUser).filter_by(user_id=u.id).one().site_role == "Explorer"
    login(api, idp, {"email": "ann@example.org", "roles": "single-group"})     # a single string is a list of one
    assert names(api, "ann@example.org") == [("single-group", "corp", "oidc")]


@pytest.mark.parametrize("override", [
    {"wrong_key": True},
    {"iss": "https://other-issuer.example"},
    {"aud": "someone-else"},
    {"exp_in": -600},
    {"nonce": "not-the-nonce"},
], ids=["wrong-key", "issuer", "audience", "expired", "nonce"])
def test_invalid_id_tokens_are_rejected(api, idp, override):
    configure(api, idp)
    c, r = login(api, idp, **override)
    assert sso_error(r) == "bad_response"
    with api.factory() as db:
        assert db.query(m.User).filter_by(username="ann").count() == 0
    assert c.get("/api/server/auth/me").status_code == 401


def test_state_is_single_use_unknown_state_and_idp_error(api, idp):
    configure(api, idp)
    c = browser(api)
    loc = start(c)
    q = idp.approve(loc)
    ok = c.get("/api/server/auth/sso/oidc/callback", params=q, follow_redirects=False)
    assert "chartlane_session" in ok.headers["set-cookie"]
    idp.codes[q["code"]] = {"challenge": "x", "redirect_uri": CALLBACK, "nonce": "n", "claims": {}, "client_id": idp.CLIENT_ID}
    assert sso_error(browser(api).get("/api/server/auth/sso/oidc/callback", params=q, follow_redirects=False)) == "bad_state"
    assert sso_error(browser(api).get("/api/server/auth/sso/oidc/callback", params={"code": "c", "state": "nope"}, follow_redirects=False)) == "bad_state"
    assert sso_error(browser(api).get("/api/server/auth/sso/oidc/callback", follow_redirects=False)) == "bad_state"
    loc2 = start(browser(api))
    state = urllib.parse.parse_qs(urllib.parse.urlparse(loc2).query)["state"][0]
    assert sso_error(browser(api).get("/api/server/auth/sso/oidc/callback", params={"error": "access_denied", "state": state}, follow_redirects=False)) == "bad_response"


def test_pkce_is_enforced_by_the_provider_and_the_verifier_is_not_reused(api, idp):
    configure(api, idp)
    c = browser(api)
    loc1, loc2 = start(c), start(c)
    q1 = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(loc1).query).items()}
    q2 = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(loc2).query).items()}
    assert q1["code_challenge"] != q2["code_challenge"] and q1["state"] != q2["state"] and q1["nonce"] != q2["nonce"]
    # a code issued for a different challenge (attacker's) cannot be redeemed with our verifier
    idp.overrides = {}
    q = idp.approve(loc1)
    idp.codes[q["code"]]["challenge"] = q2["code_challenge"]
    assert sso_error(c.get("/api/server/auth/sso/oidc/callback", params=q, follow_redirects=False)) == "bad_response"


def test_disabled_unknown_site_missing_username_and_unreachable_idp(api, idp):
    c = browser(api)
    assert sso_error(c.get("/api/server/auth/sso/oidc/login", follow_redirects=False)) == "disabled"
    configure(api, idp)
    assert sso_error(c.get("/api/server/auth/sso/oidc/login", params={"site": "nope"}, follow_redirects=False)) == "bad_state"
    cc, r = login(api, idp, {"preferred_username": ""})
    assert sso_error(r) == "no_username"
    loc = start(c)
    idp.overrides = {}
    q = idp.approve(loc)
    idp.close()
    assert sso_error(c.get("/api/server/auth/sso/oidc/callback", params=q, follow_redirects=False)) == "idp_unreachable"


def test_unsafe_next_unlicensed_and_inactive(api, idp):
    configure(api, idp, defaultRole="Unlicensed")
    c = browser(api)
    assert sso_error(callback(c, idp, start(c, nxt="//evil.example"), {"preferred_username": "newbie"})) == "not_licensed"
    configure(api, idp)
    c = browser(api)
    r = callback(c, idp, start(c, nxt="https://evil.example"))
    assert r.headers["location"] == "/server#/"
    with api.factory() as db:
        db.query(m.User).filter_by(username="ann").one().active = False
        db.commit()
    c = browser(api)
    assert sso_error(callback(c, idp, start(c))) == "inactive"


def test_saml_and_oidc_users_are_the_same_person(api, idp):
    configure(api, idp)
    login(api, idp)
    login(api, idp, {"groups": ["analysts"]})
    with api.factory() as db:
        assert db.query(m.User).filter_by(username="ann").count() == 1
    assert [n[0] for n in names(api)] == ["analysts"]
