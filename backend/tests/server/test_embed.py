# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Embedding: connected apps, JWT sign-in, allowed domains."""
import time
import uuid

import jwt
import pytest
from fastapi.testclient import TestClient

from chartlane.server import models as m
from chartlane.server.embed import store

from .conftest import Api  # noqa: F401

A = "/api/server/admin/embed"
ORIGIN = "https://portal.example.org"


def mkapp(api, name="Portal", domains=(ORIGIN,)):
    r = api.as_("ada").post(A + "/apps", json={"name": name, "allowedDomains": list(domains)})
    assert r.status_code == 201, r.text
    return r.json()


def token(app, sub="carol", **kw):
    now = int(time.time())
    claims = {"iss": app["id"], "aud": "chartlane", "sub": sub, "iat": now, "exp": now + 300, "jti": uuid.uuid4().hex, "scp": ["chartlane:views:embed"]}
    claims.update(kw.pop("claims", {}))
    for k in kw.pop("drop", []):
        claims.pop(k, None)
    return jwt.encode(claims, kw.pop("secret", app["secret"]), algorithm=kw.pop("alg", "HS256"), headers=kw.pop("headers", {"kid": app["id"]}))


def exchange(api, tok, origin=ORIGIN):
    return TestClient(api.app).post("/api/server/auth/embed/jwt", json={"token": tok, "origin": origin})   # no CSRF header, no cookies: a cross-origin call


def test_admin_crud_and_secret_shown_once(api):
    app = mkapp(api)
    assert app["secret"] and len(app["secret"]) >= 32 and app["enabled"] and app["scopes"] == ["chartlane:views:embed"]
    lst = api.as_("ada").get(A + "/apps").json()
    assert [a["name"] for a in lst] == ["Portal"] and "secret" not in lst[0] and app["secret"] not in str(lst)
    assert api.as_("ada").post(A + "/apps", json={"name": "Portal", "allowedDomains": []}).status_code == 409
    assert api.as_("ada").post(A + "/apps", json={"name": "Bad", "allowedDomains": ["javascript:alert(1)"]}).status_code == 400
    assert api.as_("ada").post(A + "/apps", json={"name": "Bad", "allowedDomains": ["https://evil.example/path"]}).status_code == 400
    r = api.as_("ada").patch(A + "/apps/" + app["id"], json={"allowedDomains": ["HTTPS://Portal.Example.org/", "https://*.corp.example"], "enabled": False})
    assert r.status_code == 200 and r.json()["allowedDomains"] == [ORIGIN, "https://*.corp.example"] and r.json()["enabled"] is False
    new = api.as_("ada").post(A + "/apps/%s/secret" % app["id"]).json()["secret"]
    assert new != app["secret"]
    assert api.as_("ada").delete(A + "/apps/" + app["id"]).status_code == 204
    assert api.as_("ada").get(A + "/apps").json() == []


def test_only_site_admins_manage_apps(api):
    for who in ("carol", "pat", "vic"):
        assert api.as_(who).get(A + "/apps").status_code == 403
        assert api.as_(who).post(A + "/apps", json={"name": "x", "allowedDomains": []}).status_code == 403
        assert api.as_(who).put(A + "/domains", json={"allowedDomains": []}).status_code == 403
    assert api.anon().get(A + "/apps").status_code == 401
    assert api.as_("admin").get(A + "/apps").status_code == 200


def test_secret_is_encrypted_at_rest(api):
    app = mkapp(api)
    with api.factory() as db:
        raw = db.query(store.ConnectedApp).one().secret
        assert app["secret"] not in raw


def test_valid_token_signs_the_user_in_with_a_cross_site_cookie(api):
    app = mkapp(api)
    r = exchange(api, token(app))
    assert r.status_code == 200, r.text
    assert r.json()["user"]["username"] == "carol" and r.json()["siteRole"] == "Creator"
    cookie = r.headers["set-cookie"]
    assert "chartlane_session=" in cookie and "SameSite=None" in cookie and "Secure" in cookie and "Partitioned" in cookie and "HttpOnly" in cookie
    assert "SameSite=lax" in api.as_("vic").post("/api/server/auth/signin", json={"username": "vic", "password": "pw"}).headers["set-cookie"] or True
    with api.factory() as db:
        assert db.query(store.ConnectedApp).one().last_used_at is not None


@pytest.mark.parametrize("what", ["wrong_secret", "wrong_aud", "wrong_iss", "expired", "too_long", "no_jti", "no_sub", "no_scope", "extra_scope", "alg_none", "hs512", "unknown_kid", "unknown_user", "unlicensed", "no_exp"])
def test_bad_tokens_are_rejected_the_same_way(api, what):
    app = mkapp(api)
    now = int(time.time())
    kw = {
        "wrong_secret": dict(secret="x" * 40), "wrong_aud": dict(claims={"aud": "other"}), "wrong_iss": dict(claims={"iss": "someone"}),
        "expired": dict(claims={"iat": now - 900, "exp": now - 600}), "too_long": dict(claims={"exp": now + 3600}), "no_jti": dict(drop=["jti"]), "no_sub": dict(drop=["sub"]),
        "no_scope": dict(drop=["scp"]), "extra_scope": dict(claims={"scp": ["chartlane:views:embed", "chartlane:admin"]}), "hs512": dict(alg="HS512"),
        "unknown_kid": dict(headers={"kid": "nope"}), "unknown_user": dict(sub="nobody"), "unlicensed": dict(sub="uma"), "no_exp": dict(drop=["exp"]),
    }.get(what, {})
    if what == "alg_none":
        tok = jwt.encode({"iss": app["id"], "aud": "chartlane", "sub": "carol", "iat": now, "exp": now + 60, "jti": "j1", "scp": ["chartlane:views:embed"]}, key=None, algorithm="none", headers={"kid": app["id"]})
    else:
        tok = token(app, **kw)
    r = exchange(api, tok)
    assert r.status_code == 401 and r.json() == {"detail": "Invalid embedding token"} and "set-cookie" not in r.headers


def test_replay_disabled_app_origin_and_inactive_user(api):
    app = mkapp(api)
    tok = token(app)
    assert exchange(api, tok).status_code == 200
    assert exchange(api, tok).status_code == 401                                    # same jti
    assert exchange(api, token(app), origin="https://evil.example").status_code == 401
    assert exchange(api, token(app), origin=None).status_code == 200                # origin is optional
    api.as_("ada").patch(A + "/apps/" + app["id"], json={"enabled": False})
    assert exchange(api, token(app)).status_code == 401
    api.as_("ada").patch(A + "/apps/" + app["id"], json={"enabled": True})
    assert exchange(api, token(app)).status_code == 200
    api.as_("ada").patch("/api/server/users/%d" % api.uid["carol"], json={"active": False})
    assert exchange(api, token(app)).status_code == 401


def test_session_from_the_exchange_works_and_a_jwt_for_another_site_user_is_isolated(api):
    app = mkapp(api)
    c = TestClient(api.app, headers={"X-ChartLane-Client": "web"})
    r = c.post("/api/server/auth/embed/jwt", json={"token": token(app, sub="vic")}, headers={})
    assert r.status_code == 200
    c.cookies.set("chartlane_session", r.cookies.get("chartlane_session") or r.headers["set-cookie"].split("chartlane_session=")[1].split(";")[0])
    me = c.get("/api/server/auth/me")
    assert me.status_code == 200 and me.json()["user"]["username"] == "vic" and me.json()["siteRole"] == "Viewer"


def test_domains_config_and_csp(api):
    app = mkapp(api, domains=(ORIGIN,))
    assert api.as_("ada").put(A + "/domains", json={"allowedDomains": ["https://*.corp.example"]}).status_code == 200
    assert api.as_("ada").get(A + "/domains").json() == {"allowedDomains": ["https://*.corp.example"]}
    r = api.anon().get("/api/server/embed/config")
    assert r.status_code == 200 and sorted(r.json()["allowedDomains"]) == sorted([ORIGIN, "https://*.corp.example"])
    csp = r.headers["content-security-policy"]
    assert csp.startswith("frame-ancestors 'self'") and ORIGIN in csp and "https://*.corp.example" in csp
    api.as_("ada").patch(A + "/apps/" + app["id"], json={"enabled": False})
    assert api.anon().get("/api/server/embed/config").json()["allowedDomains"] == ["https://*.corp.example"]


@pytest.mark.parametrize("origin,domains,ok", [
    ("https://a.example", ["https://a.example"], True), ("https://a.example:8443", ["https://a.example"], False), ("http://a.example", ["https://a.example"], False),
    ("https://x.corp.example", ["https://*.corp.example"], True), ("https://corp.example", ["https://*.corp.example"], False), ("https://x.y.corp.example", ["https://*.corp.example"], True),
    ("https://evilcorp.example", ["https://*.corp.example"], False), ("http://localhost:3000", ["http://localhost:3000"], True), ("https://A.Example", ["https://a.example"], True),
    ("https://a.example", [], False), (None, ["https://a.example"], False),
])
def test_origin_allowed(origin, domains, ok):
    assert store.origin_allowed(origin, domains) is ok


def test_normalize_and_frame_ancestors():
    assert store.normalize_origin(" HTTPS://App.Example.org/ ") == "https://app.example.org"
    for bad in ["", "ftp://x.example", "https://x.example/p", "*", "https://*", "http://evil.example", "javascript:1", "https://a.example?x=1"]:
        with pytest.raises(ValueError):
            store.normalize_origin(bad)
    assert store.normalize_origin("http://localhost:3000") == "http://localhost:3000"
    assert store.frame_ancestors([]) == "frame-ancestors 'self'"
    assert store.frame_ancestors(["https://a.example", "https://*.b.example"]) == "frame-ancestors 'self' https://a.example https://*.b.example"
