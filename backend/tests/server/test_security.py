# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Password hashing, local sign-in with lockout, session tokens."""
import datetime as dt

import jwt
import pytest

from chartlane.server import models as m
from chartlane.server import security as sec
from chartlane.server.config import get_settings

from .conftest import mkuser


@pytest.fixture
def settings(monkeypatch):
    monkeypatch.setenv("CHARTLANE_SECRET", "k" * 48)
    return get_settings()


class Mini:
    pass


@pytest.fixture
def mini(db):
    w = Mini()
    w.site = m.Site(name="Default", content_url="default")
    db.add(w.site)
    db.flush()
    w.carol = mkuser(db, "carol", "Creator", w.site)
    return w


def test_hash_and_verify():
    h = sec.hash_password("hunter2")
    assert h != "hunter2" and "hunter2" not in h
    assert sec.verify_password("hunter2", h) and not sec.verify_password("hunter3", h)
    assert sec.hash_password("hunter2") != h                      # salted
    assert not sec.verify_password("x", None) and not sec.verify_password("x", "") and not sec.verify_password("x", "not-a-hash")


def test_authenticate_local_ok_and_resets_failures(db):
    u = mkuser(db, "ann", password="pw1")
    u.failed_logins = 3; db.flush()
    got = sec.authenticate_local(db, "ann", "pw1")
    assert got.id == u.id and u.failed_logins == 0 and u.last_login is not None


@pytest.mark.parametrize("name,pw", [("ann", "wrong"), ("nobody", "pw1"), ("ann", ""), ("", "pw1")])
def test_authenticate_local_failures_look_the_same(db, name, pw):
    mkuser(db, "ann", password="pw1")
    assert sec.authenticate_local(db, name, pw) is None


def test_lockout_after_five_failures(db):
    u = mkuser(db, "ann", password="pw1")
    for _ in range(5):
        assert sec.authenticate_local(db, "ann", "bad") is None
    assert u.failed_logins == 5 and u.locked_until is not None and u.locked_until > m.utcnow()
    assert sec.authenticate_local(db, "ann", "pw1") is None        # correct password still refused while locked
    u.locked_until = m.utcnow() - dt.timedelta(seconds=1); db.flush()
    assert sec.authenticate_local(db, "ann", "pw1").id == u.id     # lock expired
    assert u.failed_logins == 0 and u.locked_until is None


def test_inactive_ldap_and_passwordless_users_cannot_use_local_sign_in(db):
    u = mkuser(db, "ann", password="pw1"); u.active = False; db.flush()
    assert sec.authenticate_local(db, "ann", "pw1") is None
    mkuser(db, "bob", password="pw2", source="ldap", domain="corp")
    assert sec.authenticate_local(db, "bob", "pw2") is None
    mkuser(db, "cy")
    assert sec.authenticate_local(db, "cy", "") is None and sec.authenticate_local(db, "cy", "x") is None


def test_session_roundtrip(db, mini, settings):
    token, row = sec.issue_session(db, mini.carol, mini.site.id, settings, user_agent="pytest")
    assert row.user_id == mini.carol.id and row.site_id == mini.site.id and row.revoked is False and row.user_agent == "pytest"
    claims = jwt.decode(token, settings.secret, algorithms=["HS256"])
    assert claims["sub"] == str(mini.carol.id) or claims["sub"] == mini.carol.id
    assert claims["sid"] == row.id and claims["site"] == mini.site.id and "exp" in claims and "iat" in claims
    user, site_id, session = sec.verify_token(db, token, settings)
    assert user.id == mini.carol.id and site_id == mini.site.id and session.id == row.id
    assert (row.expires_at - m.utcnow()).total_seconds() == pytest.approx(settings.session_hours * 3600, abs=30)


def test_verify_token_rejections(db, mini, settings, monkeypatch):
    token, row = sec.issue_session(db, mini.carol, mini.site.id, settings)
    assert sec.verify_token(db, token + "x", settings) is None
    assert sec.verify_token(db, "garbage", settings) is None and sec.verify_token(db, "", settings) is None
    monkeypatch.setenv("CHARTLANE_SECRET", "z" * 48)
    assert sec.verify_token(db, token, get_settings()) is None      # other signing key
    forged = jwt.encode({"sub": str(mini.carol.id), "sid": row.id, "site": mini.site.id, "exp": 4102444800}, "wrong-key" * 6, algorithm="HS256")
    assert sec.verify_token(db, forged, settings) is None
    unsigned = jwt.encode({"sub": str(mini.carol.id), "sid": row.id, "site": mini.site.id}, None, algorithm="none")
    assert sec.verify_token(db, unsigned, settings) is None
    row.expires_at = m.utcnow() - dt.timedelta(minutes=1); db.flush()
    assert sec.verify_token(db, token, settings) is None            # row expired even though the JWT is valid
    row.expires_at = m.utcnow() + dt.timedelta(hours=1); db.flush()
    assert sec.verify_token(db, token, settings) is not None
    sec.revoke_session(db, row.id)
    assert sec.verify_token(db, token, settings) is None
    token2, _ = sec.issue_session(db, mini.carol, mini.site.id, settings)
    mini.carol.active = False; db.flush()
    assert sec.verify_token(db, token2, settings) is None


def test_expired_jwt(db, mini, settings):
    token, row = sec.issue_session(db, mini.carol, mini.site.id, settings)
    old = jwt.encode({"sub": str(mini.carol.id), "sid": row.id, "site": mini.site.id, "iat": 1, "exp": 2}, settings.secret, algorithm="HS256")
    assert sec.verify_token(db, old, settings) is None
