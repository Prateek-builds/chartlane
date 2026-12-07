# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""chartlane.server.sso.saml functions without HTTP."""
import base64

import pytest

from chartlane.server.config import get_settings
from chartlane.server.sso import SsoError, saml

from .sso_fakes import FakeSamlIdP

BASE = "https://chartlane.example.org"
ACS = BASE + "/api/server/auth/sso/saml/acs"
SP = BASE + "/api/server/auth/sso/saml/metadata"
ATTRS = {"uid": ["ann"], "displayName": ["Ann Archer"], "mail": ["ann@example.org"], "groups": ["finance", "analysts"]}


@pytest.fixture
def idp():
    return FakeSamlIdP()


def cfg(idp, **extra):
    c = {"usernameAttribute": "uid", "nameAttribute": "displayName", "emailAttribute": "mail", "groupsAttribute": "groups"}
    c.update(saml.parse_idp_metadata(idp.metadata_xml()))
    c.update(extra)
    return c


def test_parse_idp_metadata(idp):
    d = saml.parse_idp_metadata(idp.metadata_xml())
    assert d["idpEntityId"] == idp.ENTITY and d["idpSsoUrl"] == idp.SSO
    assert idp.cert.replace("-----BEGIN CERTIFICATE-----", "").replace("-----END CERTIFICATE-----", "").replace("\n", "") in d["idpCertificate"].replace("\n", "")
    for bad in ["", "<a/>", "not xml", "<md:EntityDescriptor xmlns:md='urn:oasis:names:tc:SAML:2.0:metadata' entityID='x'/>"]:
        with pytest.raises(SsoError) as e:
            saml.parse_idp_metadata(bad)
        assert e.value.code == "bad_response"


def test_sp_metadata_and_acs(idp):
    assert saml.acs_url(BASE) == ACS
    xml = saml.sp_metadata_xml(cfg(idp, publicUrl=BASE), BASE)
    assert 'entityID="%s"' % SP in xml and ACS in xml and "HTTP-POST" in xml
    xml = saml.sp_metadata_xml(cfg(idp, spEntityId="urn:chartlane:sp"), BASE)
    assert 'entityID="urn:chartlane:sp"' in xml


def test_start_login_builds_a_redirect_with_the_request_id(idp):
    url, rid = saml.start_login(cfg(idp), BASE, "relay-123")
    assert url.startswith(idp.SSO + "?")
    got_id, relay, xml = idp.request_id(url)
    assert got_id == rid and relay == "relay-123" and ACS in xml and SP in xml


def run(idp, c=None, rid="ONELOGIN_req", seen=None, **kw):
    seen = seen if seen is not None else set()

    def remember(assertion_id, not_on_or_after):
        if assertion_id in seen:
            return False
        seen.add(assertion_id)
        return True
    b64 = idp.response(ACS, SP, rid, attrs=kw.pop("attrs", ATTRS), **kw)
    return saml.process_response(c or cfg(idp), BASE, b64, rid, get_settings(), remember)


def test_valid_response_becomes_an_identity(idp):
    i = run(idp)
    assert (i.username, i.full_name, i.email, i.provider) == ("ann", "Ann Archer", "ann@example.org", "saml")
    assert i.groups == frozenset({"finance", "analysts"}) and i.domain == get_settings().ldap_domain and i.default_role == "Viewer"
    i = run(idp, cfg(idp, usernameAttribute="", domain="corp", defaultRole="Explorer"), attrs={"displayName": ["Ann"]})
    assert i.username == "ann@example.org" and i.domain == "corp" and i.default_role == "Explorer" and i.groups == frozenset()


@pytest.mark.parametrize("kw", [{"sign": "none"}, {"sign": "response"}, {"expires_in": -600}, {"audience": "x"}, {"destination": "https://chartlane.example.org/o"},
                                {"issuer": "https://rogue"}], ids=["unsigned", "response-only", "expired", "audience", "destination", "issuer"])
def test_bad_responses_raise(idp, kw):
    with pytest.raises(SsoError) as e:
        run(idp, **kw)
    assert e.value.code == "bad_response"


def test_wrong_key_wrong_request_and_replay(idp):
    with pytest.raises(SsoError) as e:
        run(idp, key=idp.other_key, cert=idp.other_cert)
    assert e.value.code == "bad_response"
    with pytest.raises(SsoError) as e:
        saml.process_response(cfg(idp), BASE, idp.response(ACS, SP, "ONELOGIN_other", attrs=ATTRS), "ONELOGIN_req", get_settings(), lambda a, b: True)
    assert e.value.code == "bad_response"
    seen = set()
    run(idp, seen=seen, assertion_id="_same")
    with pytest.raises(SsoError) as e:
        run(idp, seen=seen, assertion_id="_same")
    assert e.value.code == "replay"
    with pytest.raises(SsoError) as e:
        run(idp, attrs={"displayName": ["x"]})
    assert e.value.code == "no_username"


def test_garbage_input_is_bad_response(idp):
    for junk in ["", "%%%%", base64.b64encode(b"<not-saml/>").decode()]:
        with pytest.raises(SsoError) as e:
            saml.process_response(cfg(idp), BASE, junk, "r", get_settings(), lambda a, b: True)
        assert e.value.code == "bad_response"
