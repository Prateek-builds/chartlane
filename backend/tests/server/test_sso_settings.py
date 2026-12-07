# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""SSO storage, admin API and helpers."""
import datetime as dt

import pytest

from chartlane.server import models as m
from chartlane.server.sso import SsoError, store

from .conftest import Api  # noqa: F401
from .sso_fakes import FakeOidcIdP, FakeSamlIdP


def _db(api):
    return api.factory()


def test_save_and_get_setting_encrypts_the_client_secret(api):
    with _db(api) as db:
        store.save_setting(db, "oidc", True, {"discoveryUrl": "http://x/.well-known/openid-configuration", "clientId": "c", "clientSecret": "topsecret", "bogus": None})
        db.commit()
    with _db(api) as db:
        raw = db.query(store.SsoSetting).filter_by(protocol="oidc").one()
        assert raw.config["clientSecret"].startswith("enc:") and "topsecret" not in str(raw.config)
        assert "bogus" not in raw.config
        got = store.get_setting(db, "oidc")
        assert got["enabled"] is True and got["config"]["clientSecret"] == "topsecret"
        pub = store.public_view(got)
        assert "clientSecret" not in pub["config"] and pub["config"]["hasClientSecret"] is True and pub["configured"] is True
        # empty secret on a later save keeps the stored one
        store.save_setting(db, "oidc", True, {"discoveryUrl": "http://x/d", "clientId": "c2", "clientSecret": ""})
        db.commit()
        assert store.get_setting(db, "oidc")["config"]["clientSecret"] == "topsecret"
        assert store.get_setting(db, "saml") is None


def test_state_is_single_use_and_expires(api):
    with _db(api) as db:
        t = store.create_state(db, "saml", {"site": "default", "next": "/x"})
        assert len(t) >= 24
        assert store.consume_state(db, "oidc", t) is None      # wrong protocol (and the state survives? it must not be consumed by a wrong protocol)
        assert store.consume_state(db, "saml", t) == {"site": "default", "next": "/x"}
        assert store.consume_state(db, "saml", t) is None      # used
        t2 = store.create_state(db, "oidc", {"a": 1}, ttl_seconds=-1)
        assert store.consume_state(db, "oidc", t2) is None      # expired
        assert store.consume_state(db, "oidc", "nope") is None


def test_replay_memory_and_purge(api):
    with _db(api) as db:
        soon = dt.datetime.utcnow() + dt.timedelta(minutes=5)
        assert store.remember_assertion(db, "_a1", soon) is True
        assert store.remember_assertion(db, "_a1", soon) is False
        store.remember_assertion(db, "_old", dt.datetime.utcnow() - dt.timedelta(minutes=5))
        store.create_state(db, "saml", {}, ttl_seconds=-5)
        store.purge_expired(db)
        db.flush()
        assert db.query(store.SsoReplay).filter_by(assertion_id="_old").count() == 0
        assert db.query(store.SsoReplay).filter_by(assertion_id="_a1").count() == 1
        assert db.query(store.SsoState).count() == 0


@pytest.mark.parametrize("value,expected", [
    ("/server#/workbooks/3", "/server#/workbooks/3"), ("/server?x=1", "/server?x=1"), (None, "/server#/"), ("", "/server#/"),
    ("https://evil.example/x", "/server#/"), ("//evil.example", "/server#/"), ("/\\evil.example", "/server#/"), ("javascript:alert(1)", "/server#/"),
    ("/ok\r\nSet-Cookie: a=b", "/server#/"), ("relative/path", "/server#/"),
])
def test_safe_next(value, expected):
    assert store.safe_next(value) == expected


def test_public_base_url():
    assert store.public_base_url({"publicUrl": "https://chartlane.corp/"}, "http://testserver/") == "https://chartlane.corp"
    assert store.public_base_url({}, "http://testserver/") == "http://testserver"


# ------------------------------------------------------------------ admin API
def test_admin_api_requires_server_admin(api):
    for who in ("ada", "carol", "vic"):
        assert api.as_(who).get("/api/server/admin/sso").status_code == 403
        assert api.as_(who).put("/api/server/admin/sso/saml", json={"enabled": False, "config": {}}).status_code == 403
    assert api.anon().get("/api/server/admin/sso").status_code == 401
    r = api.as_("admin").get("/api/server/admin/sso")
    assert r.status_code == 200
    assert r.json() == {"saml": {"enabled": False, "configured": False, "config": {}}, "oidc": {"enabled": False, "configured": False, "config": {}}}


def test_admin_saml_metadata_upload_fills_the_config(api):
    idp = FakeSamlIdP()
    c = api.as_("admin")
    r = c.post("/api/server/admin/sso/saml/idp-metadata", json={"xml": idp.metadata_xml()})
    assert r.status_code == 200
    body = r.json()
    assert body["idpEntityId"] == idp.ENTITY and body["idpSsoUrl"] == idp.SSO and "BEGIN" not in body["idpCertificate"] or body["idpCertificate"]
    assert c.post("/api/server/admin/sso/saml/idp-metadata", json={"xml": "<not-metadata/>"}).status_code == 400
    r = c.put("/api/server/admin/sso/saml", json={"enabled": True, "config": {"idpMetadataXml": idp.metadata_xml(), "usernameAttribute": "uid", "groupsAttribute": "groups", "evil": "dropped"}})
    assert r.status_code == 200, r.text
    cfg = r.json()["config"]
    assert r.json()["enabled"] and r.json()["configured"] and cfg["idpSsoUrl"] == idp.SSO and cfg["usernameAttribute"] == "uid" and "evil" not in cfg
    assert c.get("/api/server/admin/sso").json()["saml"]["config"]["idpEntityId"] == idp.ENTITY


def test_admin_cannot_enable_an_unconfigured_provider_or_bad_role(api):
    c = api.as_("admin")
    r = c.put("/api/server/admin/sso/saml", json={"enabled": True, "config": {}})
    assert r.status_code == 400 and "Not configured" in r.json()["detail"]
    idp = FakeSamlIdP()
    r = c.put("/api/server/admin/sso/saml", json={"enabled": False, "config": {"idpMetadataXml": idp.metadata_xml(), "defaultRole": "Emperor"}})
    assert r.status_code == 400
    r = c.put("/api/server/admin/sso/oidc", json={"enabled": True, "config": {"discoveryUrl": "http://127.0.0.1:1/none", "clientId": "c", "clientSecret": "s"}})
    assert r.status_code == 400 and "Discovery" in r.json()["detail"]


def test_admin_oidc_discover_and_secret_is_never_returned(api):
    idp = FakeOidcIdP()
    try:
        c = api.as_("admin")
        r = c.post("/api/server/admin/sso/oidc/discover", json={"url": idp.discovery})
        assert r.status_code == 200 and r.json()["issuer"] == idp.issuer and r.json()["jwksUri"].endswith("/jwks") and r.json()["tokenEndpoint"].endswith("/token")
        assert c.post("/api/server/admin/sso/oidc/discover", json={"url": "http://127.0.0.1:1/x"}).status_code == 400
        r = c.put("/api/server/admin/sso/oidc", json={"enabled": True, "config": {"discoveryUrl": idp.discovery, "clientId": idp.CLIENT_ID, "clientSecret": idp.CLIENT_SECRET}})
        assert r.status_code == 200, r.text
        assert idp.CLIENT_SECRET not in r.text and r.json()["config"]["hasClientSecret"] is True
        assert idp.CLIENT_SECRET not in c.get("/api/server/admin/sso").text
        # saving again without the secret keeps it
        r = c.put("/api/server/admin/sso/oidc", json={"enabled": True, "config": {"discoveryUrl": idp.discovery, "clientId": idp.CLIENT_ID, "label": "Corp login"}})
        assert r.status_code == 200 and r.json()["config"]["hasClientSecret"] is True
        provs = api.anon().get("/api/server/auth/sso/providers").json()["providers"]
        assert provs == [{"protocol": "oidc", "label": "Corp login", "loginUrl": "/api/server/auth/sso/oidc/login"}]
    finally:
        idp.close()


def test_providers_lists_only_enabled_configured(api):
    assert api.anon().get("/api/server/auth/sso/providers").json() == {"providers": []}
    idp = FakeSamlIdP()
    c = api.as_("admin")
    c.put("/api/server/admin/sso/saml", json={"enabled": True, "config": {"idpMetadataXml": idp.metadata_xml()}})
    assert [p["protocol"] for p in api.anon().get("/api/server/auth/sso/providers").json()["providers"]] == ["saml"]
    c.put("/api/server/admin/sso/saml", json={"enabled": False, "config": {}})
    assert api.anon().get("/api/server/auth/sso/providers").json() == {"providers": []}
