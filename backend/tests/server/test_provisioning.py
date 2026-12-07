# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Provisioning of external identities and ViewerContext."""
from chartlane.server import models as m
from chartlane.server.auth_providers import ExternalIdentity
from chartlane.server.config import get_settings
from chartlane.server.provisioning import build_viewer_context, sync_identity


def ident(groups=("dev", "eng"), name="ann"):
    return ExternalIdentity(username=name, full_name=name.title() + " X", email=name + "@example.org", domain="EXAMPLE", groups=frozenset(groups), provider="ldap")


def test_first_sign_in_creates_user_membership_and_groups(db, world, monkeypatch):
    monkeypatch.setenv("CHARTLANE_LDAP_DEFAULT_ROLE", "Explorer")
    u = sync_identity(db, ident(), world.site.id, get_settings())
    assert u.auth_source == "ldap" and u.domain == "EXAMPLE" and u.display_name == "Ann X" and u.email == "ann@example.org" and u.password_hash is None
    su = db.query(m.SiteUser).filter_by(user_id=u.id, site_id=world.site.id).one()
    assert su.site_role == "Explorer"
    names = {g.name for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == u.id)}
    assert names == {"dev", "eng"}
    g = db.query(m.Group).filter_by(site_id=world.site.id, name="dev").one()
    assert g.source == "ldap" and g.domain == "EXAMPLE"
    ctx = build_viewer_context(db, u, world.site.id)
    assert ctx.username == "ann" and ctx.full_name == "Ann X" and ctx.domain == "EXAMPLE" and ctx.site == "default" and ctx.email == "ann@example.org"
    assert ctx.groups == frozenset({"dev", "eng", "All Users"}) and ctx.is_member_of("eng") and ctx.is_member_of("All Users")


def test_second_sign_in_syncs_membership_and_keeps_role_and_local_groups(db, world, monkeypatch):
    s = get_settings()
    u = sync_identity(db, ident(), world.site.id, s)
    su = db.query(m.SiteUser).filter_by(user_id=u.id).one(); su.site_role = "Creator"; db.flush()          # admin promoted them
    db.add(m.GroupUser(group_id=world.finance.id, user_id=u.id)); db.flush()                                  # a local group
    u2 = sync_identity(db, ident(groups=("eng", "ops")), world.site.id, s)
    assert u2.id == u.id and db.query(m.User).filter_by(username="ann").count() == 1
    assert db.query(m.SiteUser).filter_by(user_id=u.id).one().site_role == "Creator"                          # never downgraded
    names = {g.name for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == u.id)}
    assert names == {"eng", "ops", "finance"}                                                                 # dev removed, local finance kept


def test_auto_create_groups_off_and_minimum_role(db, world, monkeypatch):
    monkeypatch.setenv("CHARTLANE_LDAP_AUTO_CREATE_GROUPS", "false")
    existing = m.Group(site_id=world.site.id, name="eng", domain="EXAMPLE", source="ldap", minimum_site_role="Creator")
    db.add(existing); db.flush()
    u = sync_identity(db, ident(), world.site.id, get_settings())
    names = {g.name for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == u.id)}
    assert names == {"eng"}                                                                                    # dev does not exist and is not created
    assert db.query(m.SiteUser).filter_by(user_id=u.id).one().site_role == "Creator"                           # raised by the group's minimum role


def test_server_admin_flag_is_never_touched(db, world):
    sam = m.User(username="ann", domain="EXAMPLE", display_name="x", auth_source="ldap", server_admin=True)
    db.add(sam); db.flush()
    u = sync_identity(db, ident(), world.site.id, get_settings())
    assert u.id == sam.id and u.server_admin is True


def test_local_user_with_same_name_is_not_hijacked(db, world):
    local = mkuser_local(db, "ann")
    u = sync_identity(db, ident(), world.site.id, get_settings())
    assert u.id != local.id and u.domain == "EXAMPLE"


def mkuser_local(db, name):
    u = m.User(username=name, domain="local", display_name=name, auth_source="local")
    db.add(u); db.flush()
    return u


def test_viewer_context_for_local_user(db, world):
    ctx = build_viewer_context(db, world.vic, world.site.id)
    assert ctx.username == "vic" and ctx.domain == "local" and ctx.site == "default"
    assert ctx.groups == frozenset({"analysts", "finance", "All Users"})
