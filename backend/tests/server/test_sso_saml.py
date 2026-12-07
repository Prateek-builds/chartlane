# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SAML 2.0 sign-in against a fake IdP that signs assertions."""
import base64
import urllib.parse

import pytest
from fastapi.testclient import TestClient

from chartlane.server import models as m
from chartlane.server.auth_providers import ExternalIdentity
from chartlane.server import provisioning
from chartlane.server.config import get_settings

from .conftest import Api  # noqa: F401
from .sso_fakes import FakeSamlIdP

BASE = "https://chartlane.example.org"
ACS = BASE + "/api/server/auth/sso/saml/acs"
SP = BASE + "/api/server/auth/sso/saml/metadata"
CFG = {"publicUrl": BASE, "usernameAttribute": "uid", "nameAttribute": "displayName", "emailAttribute": "mail", "groupsAttribute": "groups"}
ATTRS = {"uid": ["ann"], "displayName": ["Ann Archer"], "mail": ["ann@example.org"], "groups": ["finance", "analysts"]}


@pytest.fixture
def idp():
    return FakeSamlIdP()


def configure(api, idp, enabled=True, **extra):
    cfg = dict(CFG, idpMetadataXml=idp.metadata_xml(), **extra)
    r = api.as_("admin").put("/api/server/admin/sso/saml", json={"enabled": enabled, "config": cfg})
    assert r.status_code == 200, r.text


def browser(api):
    """A cross-site browser: no X-ChartLane-Client header (the IdP posts the form)."""
    return TestClient(api.app)


def start(client, idp, nxt="/server#/workbooks", site="default"):
    r = client.get("/api/server/auth/sso/saml/login", params={"site": site, "next": nxt}, follow_redirects=False)
    assert r.status_code == 302, r.text
    assert r.headers["location"].startswith(idp.SSO + "?")
    rid, relay, _ = idp.request_id(r.headers["location"])
    return rid, relay


def post_acs(client, idp, relay, rid, attrs=ATTRS, **kw):
    saml = idp.response(ACS, SP, rid, attrs=attrs, **kw)
    return client.post("/api/server/auth/sso/saml/acs", data={"SAMLResponse": saml, "RelayState": relay}, follow_redirects=False)


def sso_error(r):
    assert r.status_code == 303, (r.status_code, r.text)
    frag = urllib.parse.urlparse(r.headers["location"]).fragment
    assert "chartlane_session" not in r.cookies and "chartlane_session" not in r.headers.get("set-cookie", "")
    return urllib.parse.parse_qs(urllib.parse.urlparse(frag).query)["sso_error"][0]


def login(api, idp, **kw):
    c = browser(api)
    rid, relay = start(c, idp)
    return c, post_acs(c, idp, relay, rid, **kw)


def user(api, name="ann"):
    with api.factory() as db:
        return db.query(m.User).filter_by(username=name).one_or_none()


def groups_of(api, name="ann"):
    with api.factory() as db:
        u = db.query(m.User).filter_by(username=name).one()
        return sorted((g.name, g.domain, g.source) for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == u.id))


# ---------------------------------------------------------------- happy path
def test_sp_initiated_sign_in_creates_user_groups_and_a_session(api, idp):
    configure(api, idp)
    c, r = login(api, idp)
    assert r.status_code == 303 and r.headers["location"] == "/server#/workbooks"
    assert "chartlane_session" in r.headers["set-cookie"] and "HttpOnly" in r.headers["set-cookie"]
    me = c.get("/api/server/auth/me")
    assert me.status_code == 200
    body = me.json()
    assert body["user"]["username"] == "ann" and body["user"]["displayName"] == "Ann Archer" and body["user"]["email"] == "ann@example.org"
    assert body["siteRole"] == "Viewer" and {"finance", "analysts"} <= set(body["groups"])
    u = user(api)
    assert u.domain == "ldap" and u.auth_source == "saml" and u.password_hash is None
    assert groups_of(api) == [("analysts", "ldap", "saml"), ("finance", "ldap", "saml")]


def test_same_viewer_context_as_ldap(api, idp):
    configure(api, idp)
    login(api, idp)
    with api.factory() as db:
        site = db.query(m.Site).filter_by(content_url="default").one()
        saml_ctx = provisioning.build_viewer_context(db, db.query(m.User).filter_by(username="ann").one(), site.id)
        ldap_identity = ExternalIdentity("bob", "Bob B", "bob@example.org", "ldap", frozenset({"finance", "analysts"}), "ldap")
        bob = provisioning.sync_identity(db, ldap_identity, site.id, get_settings())
        ldap_ctx = provisioning.build_viewer_context(db, bob, site.id)
        assert saml_ctx.groups == ldap_ctx.groups and saml_ctx.domain == ldap_ctx.domain == "ldap" and saml_ctx.site == ldap_ctx.site
        assert saml_ctx.username == "ann" and saml_ctx.full_name == "Ann Archer" and saml_ctx.email == "ann@example.org"


def test_name_id_is_the_username_when_no_attribute_is_mapped(api, idp):
    configure(api, idp, usernameAttribute="")
    c, r = login(api, idp, attrs={"displayName": ["Ann Archer"]})
    assert r.status_code == 303 and "chartlane_session" in r.headers["set-cookie"]
    assert user(api, "ann@example.org") is not None


def test_default_role_domain_and_unified_ldap_user(api, idp):
    configure(api, idp, defaultRole="Explorer")
    with api.factory() as db:
        site = db.query(m.Site).filter_by(content_url="default").one()
        ldap_user = provisioning.sync_identity(db, ExternalIdentity("ann", "Ann (ldap)", None, "ldap", frozenset({"finance"}), "ldap"), site.id, get_settings())
        uid = ldap_user.id
        db.commit()
    c, r = login(api, idp)
    assert r.status_code == 303 and "chartlane_session" in r.headers["set-cookie"]
    with api.factory() as db:
        assert db.query(m.User).filter_by(username="ann").count() == 1      # one person, one user
        assert db.query(m.User).filter_by(username="ann").one().id == uid
        assert db.query(m.Group).filter_by(name="finance", domain="ldap").count() == 1   # the LDAP group row is reused
    assert groups_of(api) == [("analysts", "ldap", "saml"), ("finance", "ldap", "ldap")]
    # an existing membership keeps its role; the default role only applies to new memberships
    assert c.get("/api/server/auth/me").json()["siteRole"] == "Viewer"
    # brand new user gets the configured default role
    c2, r2 = login(api, idp, attrs=dict(ATTRS, uid=["zed"], mail=["zed@example.org"]))
    assert c2.get("/api/server/auth/me").json()["siteRole"] == "Explorer"


def test_groups_are_synced_on_every_sign_in(api, idp):
    configure(api, idp)
    login(api, idp)
    login(api, idp, attrs=dict(ATTRS, groups=["analysts", "legal"]))
    assert [g[0] for g in groups_of(api)] == ["analysts", "legal"]
    login(api, idp, attrs=dict(ATTRS, groups=[]))
    assert groups_of(api) == []


def test_local_groups_are_never_touched_by_sync(api, idp):
    configure(api, idp)
    with api.factory() as db:
        site = db.query(m.Site).filter_by(content_url="default").one()
        db.add(m.Group(site_id=site.id, name="legal", domain="ldap", source="local"))
        db.commit()
    login(api, idp, attrs=dict(ATTRS, groups=["legal", "finance"]))
    assert [g[0] for g in groups_of(api)] == ["finance"]


def test_unsafe_next_falls_back_to_the_home_page(api, idp):
    configure(api, idp)
    c = browser(api)
    rid, relay = start(c, idp, nxt="https://evil.example/steal")
    r = post_acs(c, idp, relay, rid)
    assert r.headers["location"] == "/server#/"


def test_acs_works_without_the_csrf_header_but_other_posts_still_need_it(api, idp):
    configure(api, idp)
    c, r = login(api, idp)
    assert r.status_code == 303
    assert c.post("/api/server/auth/signout").status_code == 403


def test_sp_metadata(api, idp):
    assert api.anon().get("/api/server/auth/sso/saml/metadata").status_code == 404
    configure(api, idp)
    r = api.anon().get("/api/server/auth/sso/saml/metadata")
    assert r.status_code == 200 and "xml" in r.headers["content-type"]
    assert 'entityID="%s"' % SP in r.text and ACS in r.text and "HTTP-POST" in r.text


# ---------------------------------------------------------------- attacks and failures
def test_login_redirect_contains_a_real_authn_request(api, idp):
    configure(api, idp)
    c = browser(api)
    r = c.get("/api/server/auth/sso/saml/login", follow_redirects=False)
    rid, relay, xml = idp.request_id(r.headers["location"])
    assert rid and ACS in xml and SP in xml and relay


@pytest.mark.parametrize("kw", [
    {"key": "other", "cert": "other"},            # signed by another key (the cert in the metadata is the real one)
    {"sign": "none"},                              # unsigned assertion
    {"sign": "response"},                          # only the response is signed, assertions must be signed
    {"expires_in": -600},                          # already expired
    {"audience": "https://someone-else.example"},  # wrong audience
    {"destination": "https://chartlane.example.org/other"},
    {"issuer": "https://rogue-idp.example/saml"},
], ids=["wrong-key", "unsigned", "response-only", "expired", "audience", "destination", "issuer"])
def test_invalid_responses_are_rejected(api, idp, kw):
    configure(api, idp)
    kw = dict(kw)
    if kw.pop("key", None):
        kw["key"], kw["cert"] = idp.other_key, idp.other_cert
    c, r = login(api, idp, **kw)
    assert sso_error(r) == "bad_response"
    assert user(api) is None
    assert c.get("/api/server/auth/me").status_code == 401


def test_wrong_in_response_to_is_rejected(api, idp):
    configure(api, idp)
    c = browser(api)
    rid, relay = start(c, idp)
    assert sso_error(post_acs(c, idp, relay, "ONELOGIN_not_the_request")) == "bad_response"


def test_tampered_assertion_is_rejected(api, idp):
    configure(api, idp)
    c = browser(api)
    rid, relay = start(c, idp)
    saml = idp.response(ACS, SP, rid, attrs=ATTRS)
    evil = base64.b64encode(base64.b64decode(saml).replace(b"finance", b"admins")).decode()
    r = c.post("/api/server/auth/sso/saml/acs", data={"SAMLResponse": evil, "RelayState": relay}, follow_redirects=False)
    assert sso_error(r) == "bad_response" and user(api) is None


def test_garbage_response_is_rejected_without_a_stack_trace(api, idp):
    configure(api, idp)
    c = browser(api)
    rid, relay = start(c, idp)
    r = c.post("/api/server/auth/sso/saml/acs", data={"SAMLResponse": "!!!not base64 xml", "RelayState": relay}, follow_redirects=False)
    assert sso_error(r) == "bad_response"
    assert sso_error(c.post("/api/server/auth/sso/saml/acs", data={}, follow_redirects=False)) == "bad_state"


def test_state_is_single_use_and_unknown_state_is_rejected(api, idp):
    configure(api, idp)
    c = browser(api)
    rid, relay = start(c, idp)
    saml = idp.response(ACS, SP, rid, attrs=ATTRS)
    ok = c.post("/api/server/auth/sso/saml/acs", data={"SAMLResponse": saml, "RelayState": relay}, follow_redirects=False)
    assert "chartlane_session" in ok.headers["set-cookie"]
    again = browser(api).post("/api/server/auth/sso/saml/acs", data={"SAMLResponse": saml, "RelayState": relay}, follow_redirects=False)
    assert sso_error(again) == "bad_state"
    assert sso_error(post_acs(browser(api), idp, "no-such-state", rid)) == "bad_state"


def test_replayed_assertion_id_is_rejected(api, idp):
    configure(api, idp)
    c1, r1 = login(api, idp, assertion_id="_fixed_assertion_1")
    assert "chartlane_session" in r1.headers["set-cookie"]
    c2, r2 = login(api, idp, assertion_id="_fixed_assertion_1")
    assert sso_error(r2) == "replay"


def test_disabled_provider_and_unknown_site(api, idp):
    c = browser(api)
    r = c.get("/api/server/auth/sso/saml/login", follow_redirects=False)
    assert sso_error(r) == "disabled"
    configure(api, idp, enabled=False)
    assert sso_error(c.get("/api/server/auth/sso/saml/login", follow_redirects=False)) == "disabled"
    configure(api, idp)
    assert sso_error(c.get("/api/server/auth/sso/saml/login", params={"site": "nope"}, follow_redirects=False)) == "bad_state"
    rid, relay = start(c, idp)
    configure(api, idp, enabled=False)       # switched off between login and response
    assert sso_error(post_acs(c, idp, relay, rid)) == "disabled"


def test_missing_username_unlicensed_and_inactive(api, idp):
    configure(api, idp)
    c, r = login(api, idp, attrs={"displayName": ["No Uid"]})
    assert sso_error(r) == "no_username"
    configure(api, idp, defaultRole="Unlicensed")
    c, r = login(api, idp, attrs=dict(ATTRS, uid=["newbie"]))
    assert sso_error(r) == "not_licensed"
    configure(api, idp)
    login(api, idp)
    with api.factory() as db:
        db.query(m.User).filter_by(username="ann").one().active = False
        db.commit()
    c, r = login(api, idp)
    assert sso_error(r) == "inactive"


def test_local_sign_in_still_works(api, idp):
    configure(api, idp)
    assert api.as_("carol").get("/api/server/auth/me").json()["user"]["username"] == "carol"
