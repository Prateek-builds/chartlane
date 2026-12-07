# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Scheduled directory sync: group memberships follow LDAP without a sign-in."""
import datetime as dt

import pytest

from chartlane.jobs import maintenance, queue as q
from chartlane.jobs.handlers import PermanentFailure, get_handlers
from chartlane.jobs.models import JobRow
from chartlane.jobs.worker import Worker
from chartlane.server import auth_providers, models as m
from chartlane.server.auth_ldap import LdapAuthenticator
from chartlane.server.auth_providers import ExternalIdentity

from ..server.test_auth_ldap import factory, settings  # noqa: F401  (ldap3 mock directory of the sign-in tests)

NOW = dt.datetime(2030, 1, 1, 8, 0)


def test_lookup_returns_identity_without_a_password(factory):
    auth = LdapAuthenticator(settings(), factory)
    ident = auth.lookup("ann")
    assert ident.username == "ann" and ident.full_name == "Ann Archer" and ident.groups == frozenset({"dev", "eng", "all-staff", "loop"})
    assert auth.lookup("nobody") is None
    assert auth.lookup("ann)(uid=*") is None and auth.lookup("") is None
    sa = LdapAuthenticator(settings(user_dn_template=""), factory)
    assert sa.lookup("bob").groups == frozenset({"sales"})


class FakeProvider:
    name = "ldap"

    def __init__(self, directory):
        self.directory = directory

    def authenticate(self, username, password):
        return None

    def lookup(self, username):
        groups = self.directory.get(username)
        if groups is None:
            return None
        return ExternalIdentity(username=username, full_name=username.title(), email=username + "@example.org", domain="EXAMPLE", groups=frozenset(groups), provider="ldap")


def ldap_user(db, world, name, groups):
    u = m.User(username=name, domain="EXAMPLE", display_name=name, auth_source="ldap", email=name + "@example.org")
    db.add(u); db.flush()
    db.add(m.SiteUser(site_id=world.site.id, user_id=u.id, site_role="Viewer"))
    for g in groups:
        grp = db.query(m.Group).filter_by(site_id=world.site.id, name=g, domain="EXAMPLE").first() or m.Group(site_id=world.site.id, name=g, domain="EXAMPLE", source="ldap")
        db.add(grp); db.flush(); db.add(m.GroupUser(group_id=grp.id, user_id=u.id))
    db.flush()
    return u


def names(db, user):
    return {g.name for g in db.query(m.Group).join(m.GroupUser, m.GroupUser.group_id == m.Group.id).filter(m.GroupUser.user_id == user.id)}


def run_sync(db, world, monkeypatch, directory):
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,local")
    monkeypatch.setattr(auth_providers, "build_providers", lambda s: [FakeProvider(directory)])
    job = JobRow(kind="ldap_sync", site_id=world.site.id, payload={"siteId": world.site.id})
    return get_handlers()["ldap_sync"](db, job)


def test_sync_updates_memberships_deactivates_missing_users_and_spares_local_ones(db, world, monkeypatch):
    zed = ldap_user(db, world, "zed", ["old-group", "finance"])
    gone = ldap_user(db, world, "gone", ["finance"])
    out = run_sync(db, world, monkeypatch, {"zed": ["new-group", "finance"]})
    assert names(db, zed) == {"new-group", "finance"}                       # old-group removed, new-group created
    db.refresh(gone)
    assert gone.active is False and names(db, gone) == set()
    assert db.query(m.User).get(world.carol.id).active is True                # local accounts are not touched
    assert out["checked"] == 2 and out["updated"] == 1 and out["deactivated"] == 1


def test_sync_reactivates_a_user_who_is_back_in_the_directory(db, world, monkeypatch):
    zed = ldap_user(db, world, "zed", ["x"]); zed.active = False; db.flush()
    run_sync(db, world, monkeypatch, {"zed": ["x"]})
    db.refresh(zed)
    assert zed.active is True


def test_sync_without_ldap_fails_permanently(db, world, monkeypatch):
    monkeypatch.setattr(auth_providers, "build_providers", lambda s: [])
    with pytest.raises(PermanentFailure):
        get_handlers()["ldap_sync"](db, JobRow(kind="ldap_sync", site_id=world.site.id, payload={}))


def test_a_directory_outage_keeps_everyone_active(db, world, monkeypatch):
    class Down(FakeProvider):
        def lookup(self, username):
            raise OSError("ldap unreachable")
    zed = ldap_user(db, world, "zed", ["x"])
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,local")
    monkeypatch.setattr(auth_providers, "build_providers", lambda s: [Down({})])
    with pytest.raises(OSError):                                             # the job fails and is retried: nobody is deactivated on an outage
        get_handlers()["ldap_sync"](db, JobRow(kind="ldap_sync", site_id=world.site.id, payload={}))
    db.refresh(zed)
    assert zed.active is True


def test_worker_enqueues_the_sync_once_a_day_only_when_ldap_is_enabled(db, world, monkeypatch):
    monkeypatch.setenv("CHARTLANE_AUTH", "local")
    maintenance.ensure_daily_purge(db, NOW)
    assert db.query(JobRow).filter(JobRow.kind == "ldap_sync").count() == 0
    monkeypatch.setenv("CHARTLANE_AUTH", "ldap,local")
    maintenance.ensure_daily_purge(db, NOW)
    maintenance.ensure_daily_purge(db, NOW + dt.timedelta(hours=1))
    sites = db.query(m.Site).count()                                         # one job per site per day
    assert db.query(JobRow).filter(JobRow.kind == "ldap_sync").count() == sites
    maintenance.ensure_daily_purge(db, NOW + dt.timedelta(days=1))
    assert db.query(JobRow).filter(JobRow.kind == "ldap_sync").count() == 2 * sites
