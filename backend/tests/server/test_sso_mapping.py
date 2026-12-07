# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Attribute mapping and the provisioning changes shared by LDAP, SAML and OIDC."""
import pytest

from chartlane.server import models as m, provisioning
from chartlane.server.auth_providers import ExternalIdentity
from chartlane.server.config import get_settings
from chartlane.server.sso import SsoError, mapping

from .conftest import Api  # noqa: F401


def test_build_identity_defaults_and_cleaning():
    s = get_settings()
    i = mapping.build_identity("saml", {}, " ann ", None, None, ["a", " b ", "", None, "a"], s)
    assert i == ExternalIdentity("ann", "ann", None, s.ldap_domain, frozenset({"a", "b"}), "saml", "Viewer")
    i = mapping.build_identity("oidc", {"domain": "corp", "defaultRole": "Creator"}, "x", "Xavier", "x@c", "single", s)
    assert (i.domain, i.default_role, i.groups, i.full_name, i.email, i.provider) == ("corp", "Creator", frozenset({"single"}), "Xavier", "x@c", "oidc")
    assert mapping.build_identity("oidc", {"defaultRole": "Emperor"}, "x", "X", None, None, s).default_role == "Viewer"
    assert mapping.build_identity("oidc", {}, "x", "X", None, None, s).groups == frozenset()


@pytest.mark.parametrize("bad", ["", "   ", None])
def test_build_identity_needs_a_username(bad):
    with pytest.raises(SsoError) as e:
        mapping.build_identity("saml", {}, bad, "N", None, [], get_settings())
    assert e.value.code == "no_username"


def test_external_identity_default_role_is_optional():
    assert ExternalIdentity("u", "U", None, "ldap", frozenset(), "ldap").default_role is None


def test_sync_identity_uses_provider_for_source_and_default_role(api):
    s = get_settings()
    with api.factory() as db:
        site = db.query(m.Site).filter_by(content_url="default").one()
        ident = ExternalIdentity("sam", "Sam", "sam@x", "ldap", frozenset({"g1"}), "oidc", "Explorer")
        u = provisioning.sync_identity(db, ident, site.id, s)
        assert u.auth_source == "oidc"
        assert db.query(m.SiteUser).filter_by(user_id=u.id).one().site_role == "Explorer"
        assert [(g.name, g.source) for g in db.query(m.Group).filter_by(domain="ldap")] == [("g1", "oidc")]
        # no default_role on the identity: the LDAP default role setting applies (existing behaviour)
        u2 = provisioning.sync_identity(db, ExternalIdentity("lou", "Lou", None, "ldap", frozenset(), "ldap"), site.id, s)
        assert u2.auth_source == "ldap"
        assert db.query(m.SiteUser).filter_by(user_id=u2.id).one().site_role == s.ldap_default_role


def test_sync_identity_shares_group_rows_across_providers_and_spares_local_groups(api):
    s = get_settings()
    with api.factory() as db:
        site = db.query(m.Site).filter_by(content_url="default").one()
        db.add(m.Group(site_id=site.id, name="pinned", domain="ldap", source="local"))
        db.flush()
        a = provisioning.sync_identity(db, ExternalIdentity("a", "A", None, "ldap", frozenset({"team", "pinned"}), "ldap"), site.id, s)
        b = provisioning.sync_identity(db, ExternalIdentity("b", "B", None, "ldap", frozenset({"team"}), "saml"), site.id, s)
        assert db.query(m.Group).filter_by(name="team", domain="ldap").count() == 1
        assert db.query(m.Group).filter_by(name="team").one().source == "ldap"
        members = lambda u: sorted(g.name for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == u.id))
        assert members(a) == ["team"] and members(b) == ["team"]          # the local group "pinned" got nobody
        # a later sign-in with fewer groups removes the external membership only
        provisioning.sync_identity(db, ExternalIdentity("a", "A", None, "ldap", frozenset(), "oidc"), site.id, s)
        assert members(a) == []
