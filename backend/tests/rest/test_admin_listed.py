# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""The bootstrap administrator is listed like every other user (M18 final-10;."""


def test_rest_users_include_the_admin_and_count_everyone(rest, api):
    r = rest.as_("ada").get(rest.url("/users"))
    assert r.status_code == 200
    users = r.json()["users"]["user"]
    names = {u["name"] for u in users}
    assert "admin" in names and {"ada", "carol", "pat", "erin", "vic", "uma", "lee"} <= names
    admin = [u for u in users if u["name"] == "admin"][0]
    assert admin["siteRole"] == "ServerAdministrator"
    assert int(r.json()["pagination"]["totalAvailable"]) == len(users) == 8
