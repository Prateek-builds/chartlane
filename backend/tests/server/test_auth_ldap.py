# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""LDAP sign-in against ldap3's mock server, nested groups, provisioning."""
import pytest
from ldap3 import MOCK_SYNC, Connection, Server

from chartlane.server.auth_ldap import LdapAuthenticator, LdapSettings
from chartlane.server.auth_providers import ExternalIdentity, build_providers
from chartlane.server.config import get_settings

BASE = "dc=example,dc=org"
USERS = "ou=people," + BASE
GROUPS = "ou=groups," + BASE


def entries():
    return [
        ("cn=svc,%s" % BASE, {"userPassword": "svcpw", "objectClass": "person"}),
        ("uid=ann,%s" % USERS, {"userPassword": "annpw", "uid": "ann", "sAMAccountName": "ann", "cn": "Ann Archer", "displayName": "Ann Archer",
                                "mail": "ann@example.org", "objectClass": "person", "memberOf": ["cn=dev,%s" % GROUPS]}),
        ("uid=bob,%s" % USERS, {"userPassword": "bobpw", "uid": "bob", "cn": "Bob Baker", "mail": "bob@example.org", "objectClass": "person"}),
        ("cn=dev,%s" % GROUPS, {"cn": "dev", "objectClass": "group", "member": ["uid=ann,%s" % USERS], "memberOf": ["cn=eng,%s" % GROUPS]}),
        ("cn=eng,%s" % GROUPS, {"cn": "eng", "objectClass": "group", "member": ["cn=dev,%s" % GROUPS], "memberOf": ["cn=all-staff,%s" % GROUPS]}),
        ("cn=all-staff,%s" % GROUPS, {"cn": "all-staff", "objectClass": "group", "member": ["cn=eng,%s" % GROUPS, "cn=loop,%s" % GROUPS]}),
        ("cn=loop,%s" % GROUPS, {"cn": "loop", "objectClass": "group", "member": ["cn=all-staff,%s" % GROUPS], "memberOf": ["cn=all-staff,%s" % GROUPS]}),
        ("cn=sales,%s" % GROUPS, {"cn": "sales", "objectClass": "group", "member": ["uid=bob,%s" % USERS]}),     # reached only through `member`
    ]


@pytest.fixture
def factory():
    server = Server("fake_%d" % id(object()))
    boot = Connection(server, user="cn=svc,%s" % BASE, password="svcpw", client_strategy=MOCK_SYNC)
    for dn, attrs in entries():
        boot.strategy.add_entry(dn, attrs)

    def make(uri, user, password):
        return Connection(server, user=user, password=password, client_strategy=MOCK_SYNC)
    return make


def settings(**kw):
    base = dict(uri="ldap://fake", user_dn_template="uid={username},%s" % USERS, user_base=USERS, group_base=GROUPS,
                bind_dn="cn=svc,%s" % BASE, bind_password="svcpw", domain="EXAMPLE", nested="recursive")
    base.update(kw)
    return LdapSettings(**base)


def test_sign_in_returns_identity_with_nested_groups(factory):
    ident = LdapAuthenticator(settings(), factory).authenticate("ann", "annpw")
    assert ident.username == "ann" and ident.full_name == "Ann Archer" and ident.email == "ann@example.org"
    assert ident.provider == "ldap" and ident.domain == "EXAMPLE"
    assert ident.groups == frozenset({"dev", "eng", "all-staff", "loop"})      # nested and cycle-safe


def test_member_search_finds_groups_without_memberof(factory):
    ident = LdapAuthenticator(settings(), factory).authenticate("bob", "bobpw")
    assert ident.groups == frozenset({"sales"})


@pytest.mark.parametrize("name,pw", [("ann", "bad"), ("ann", ""), ("nobody", "x"), ("", "annpw"), ("ann,ou=x", "annpw"), ("*", "annpw"), ("ann)(uid=*", "annpw")])
def test_bad_credentials_and_injection_attempts(factory, name, pw):
    assert LdapAuthenticator(settings(), factory).authenticate(name, pw) is None


def test_search_mode_without_dn_template(factory):
    auth = LdapAuthenticator(settings(user_dn_template=""), factory)
    ident = auth.authenticate("ann", "annpw")
    assert ident is not None and ident.username == "ann" and "eng" in ident.groups
    assert auth.authenticate("ann", "nope") is None and auth.authenticate("ghost", "annpw") is None


def test_ldap_unreachable_is_a_failed_sign_in_not_a_crash():
    def boom(uri, user, password):
        raise OSError("connection refused")
    assert LdapAuthenticator(settings(), boom).authenticate("ann", "annpw") is None


def test_provider_registry(monkeypatch):
    monkeypatch.setenv("CHARTLANE_AUTH", "local")
    assert build_providers(get_settings()) == []                           # local accounts are not a provider object
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,local"); monkeypatch.setenv("CHARTLANE_LDAP_URI", "ldap://x")
    provs = build_providers(get_settings())
    assert [p.name for p in provs] == ["ldap"]
    # SAML and OIDC are not password providers: they sign in through /auth/sso/* (chartlane.server.sso), never through build_providers
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,saml,oidc")
    assert [p.name for p in build_providers(get_settings())] == ["ldap"]
