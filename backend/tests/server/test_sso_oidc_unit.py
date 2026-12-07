# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""chartlane.server.sso.oidc functions without the app."""
import urllib.parse

import pytest

from chartlane.server.config import get_settings
from chartlane.server.sso import SsoError, oidc

from .sso_fakes import FakeOidcIdP

BASE = "https://chartlane.example.org"
CALLBACK = BASE + "/api/server/auth/sso/oidc/callback"


@pytest.fixture
def idp():
    p = FakeOidcIdP()
    yield p
    p.close()


def cfg(idp, **extra):
    d = {"discoveryUrl": idp.discovery, "clientId": idp.CLIENT_ID, "clientSecret": idp.CLIENT_SECRET}
    d.update(extra)
    return d


def test_discover(idp):
    d = oidc.discover(idp.discovery)
    assert d["issuer"] == idp.issuer and d["authorization_endpoint"].endswith("/authorize") and d["jwks_uri"].endswith("/jwks")
    for bad in ["http://127.0.0.1:1/x", "not a url", idp.issuer + "/jwks"]:
        with pytest.raises(SsoError) as e:
            oidc.discover(bad)
        assert e.value.code == "idp_unreachable"


def test_redirect_uri_and_authorize_url(idp):
    assert oidc.redirect_uri(BASE) == CALLBACK
    url, data = oidc.start_login(cfg(idp), BASE, "state-1")
    q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(url).query).items()}
    assert url.startswith(idp.issuer + "/authorize?") and q["state"] == "state-1" and q["response_type"] == "code" and q["redirect_uri"] == CALLBACK
    assert q["code_challenge_method"] == "S256" and q["nonce"] == data["nonce"] and q["scope"] == "openid profile email"
    assert len(data["codeVerifier"]) >= 43 and data["codeVerifier"] not in url


def test_finish_login_happy_path_and_replayed_code(idp):
    c = cfg(idp)
    url, data = oidc.start_login(c, BASE, "s")
    q = idp.approve(url, {"preferred_username": "ann", "groups": ["a", "b"]})
    i = oidc.finish_login(c, BASE, q["code"], data, get_settings())
    assert (i.username, i.full_name, i.email, i.provider, i.groups) == ("ann", "Ann Archer", "ann@example.org", "oidc", frozenset({"a", "b"}))
    with pytest.raises(SsoError) as e:                       # the code was used
        oidc.finish_login(c, BASE, q["code"], data, get_settings())
    assert e.value.code == "bad_response"


@pytest.mark.parametrize("override", [{"wrong_key": True}, {"iss": "https://x"}, {"aud": "y"}, {"exp_in": -600}, {"nonce": "z"}],
                         ids=["key", "issuer", "audience", "expired", "nonce"])
def test_finish_login_rejects_bad_tokens(idp, override):
    c = cfg(idp)
    url, data = oidc.start_login(c, BASE, "s")
    idp.overrides = override
    with pytest.raises(SsoError) as e:
        oidc.finish_login(c, BASE, idp.approve(url)["code"], data, get_settings())
    assert e.value.code == "bad_response"


def test_wrong_secret_and_verifier_and_unreachable(idp):
    url, data = oidc.start_login(cfg(idp), BASE, "s")
    with pytest.raises(SsoError) as e:
        oidc.finish_login(cfg(idp, clientSecret="nope"), BASE, idp.approve(url)["code"], data, get_settings())
    assert e.value.code == "bad_response"
    with pytest.raises(SsoError) as e:
        oidc.finish_login(cfg(idp), BASE, idp.approve(url)["code"], dict(data, codeVerifier="x" * 64), get_settings())
    assert e.value.code == "bad_response"
    code = idp.approve(url)["code"]
    idp.close()
    with pytest.raises(SsoError) as e:
        oidc.finish_login(cfg(idp), BASE, code, data, get_settings())
    assert e.value.code == "idp_unreachable"


def test_claim_mapping_and_missing_username(idp):
    c = cfg(idp, usernameClaim="email", groupsClaim="roles", domain="corp")
    url, data = oidc.start_login(c, BASE, "s")
    i = oidc.finish_login(c, BASE, idp.approve(url, {"roles": "solo"})["code"], data, get_settings())
    assert i.username == "ann@example.org" and i.groups == frozenset({"solo"}) and i.domain == "corp"
    url, data = oidc.start_login(cfg(idp), BASE, "s")
    with pytest.raises(SsoError) as e:
        oidc.finish_login(cfg(idp), BASE, idp.approve(url, {"preferred_username": ""})["code"], data, get_settings())
    assert e.value.code == "no_username"
