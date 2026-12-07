# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""My Account: name, email, time zone, language, start page."""
from .conftest import Api  # noqa: F401

S = "/api/server"


def test_profile_roundtrip_and_me_carries_the_preferences(api):
    c = api.as_("carol")
    p = c.get(S + "/auth/profile").json()
    assert p["username"] == "carol" and p["identityManaged"] is False
    assert p["preferences"] == {"timeZone": "UTC", "language": "en", "startPage": "explore"}
    r = c.patch(S + "/auth/profile", json={"displayName": "Carol C.", "email": "carol@example.org", "timeZone": "Europe/London", "startPage": "favorites"})
    assert r.status_code == 200, r.text
    assert r.json()["displayName"] == "Carol C." and r.json()["preferences"]["timeZone"] == "Europe/London" and r.json()["preferences"]["startPage"] == "favorites"
    me = c.get(S + "/auth/me").json()
    assert me["user"]["displayName"] == "Carol C." and me["user"]["email"] == "carol@example.org" and me["user"]["preferences"]["startPage"] == "favorites"
    assert api.as_("erin").get(S + "/auth/profile").json()["preferences"]["startPage"] == "explore"       # personal


def test_profile_validation(api):
    c = api.as_("carol")
    for bad in ({"timeZone": "Mars/Base"}, {"startPage": "nowhere"}, {"language": "xx"}, {"email": "not-an-email"}, {"displayName": "  "}, {"displayName": 5}):
        assert c.patch(S + "/auth/profile", json=bad).status_code == 422, bad
    assert c.patch(S + "/auth/profile", json={"email": ""}).json()["email"] is None
    assert api.anon().get(S + "/auth/profile").status_code == 401


def test_directory_managed_users_cannot_change_name_or_email_but_can_set_preferences(api):
    from chartlane.server import models as m
    vic = api.as_("vic")                              # sign in first: local sign-in only serves local accounts
    with api.factory() as db:
        db.query(m.User).filter_by(username="vic").one().auth_source = "ldap"
        db.commit()
    assert vic.get(S + "/auth/profile").json()["identityManaged"] is True
    assert vic.patch(S + "/auth/profile", json={"displayName": "Vic V"}).status_code == 422
    assert vic.patch(S + "/auth/profile", json={"startPage": "recents"}).json()["preferences"]["startPage"] == "recents"


def test_change_password_checks_the_current_one_and_signs_other_sessions_out(api):
    first, second = api.as_("carol"), api.anon()
    assert second.post(S + "/auth/signin", json={"username": "carol", "password": "pw"}).status_code == 200
    assert second.get(S + "/auth/me").status_code == 200
    url = S + "/auth/password"
    assert first.post(url, json={"currentPassword": "wrong", "newPassword": "new-password-1"}).status_code == 422
    assert first.post(url, json={"currentPassword": "pw", "newPassword": "short"}).status_code == 422
    assert first.post(url, json={"currentPassword": "pw", "newPassword": "pw"}).status_code == 422
    assert first.post(url, json={"currentPassword": "pw", "newPassword": "new-password-1"}).json() == {"ok": True}
    assert first.get(S + "/auth/me").status_code == 200                     # this session stays
    assert second.get(S + "/auth/me").status_code == 401                    # the other one is signed out
    assert api.anon().post(S + "/auth/signin", json={"username": "carol", "password": "pw"}).status_code == 401
    assert api.anon().post(S + "/auth/signin", json={"username": "carol", "password": "new-password-1"}).status_code == 200


def test_directory_users_cannot_change_a_password_here(api):
    from chartlane.server import models as m
    vic = api.as_("vic")
    with api.factory() as db:
        db.query(m.User).filter_by(username="vic").one().auth_source = "ldap"
        db.commit()
    r = vic.post(S + "/auth/password", json={"currentPassword": "pw", "newPassword": "new-password-1"})
    assert r.status_code == 422 and "directory" in r.json()["detail"]
