# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Every site starts with Hourly, Daily, Weekly and Weekday mornings schedules, seeded once (ix-server-3)."""
from chartlane.jobs.models import Schedule
from chartlane.server import bootstrap, models as m

from .conftest import Api  # noqa: F401

S = "/api/server"
NAMES = ["Daily (6 am)", "Hourly", "Weekday mornings", "Weekly (Monday 6 am)"]


def names(api):
    with api.factory() as db:
        return sorted(r.name for r in db.query(Schedule))


def test_a_fresh_server_has_the_four_default_schedules(api):
    assert names(api) == NAMES
    rows = {r["name"]: r for r in api.as_("ada").get(S + "/schedules").json()}
    assert sorted(rows) == NAMES
    assert rows["Weekday mornings"]["weekdays"] == [0, 1, 2, 3, 4] and rows["Weekday mornings"]["timeOfDay"] == "06:00"
    assert rows["Hourly"]["frequency"] == "hourly" and rows["Weekly (Monday 6 am)"]["weekdays"] == [0]
    assert all(r["nextRunAt"] for r in rows.values())                      # they are scheduled, not just stored
    # every signed-in user can list them for the Subscribe dialog
    assert sorted(r["name"] for r in api.as_("carol").get(S + "/schedules").json()) == NAMES


def test_a_second_start_adds_none_and_deleted_ones_do_not_return(api):
    bootstrap.reset_factories()
    api.factory = bootstrap.get_session_factory()
    assert names(api) == NAMES
    rows = {r["name"]: r for r in api.as_("ada").get(S + "/schedules").json()}
    assert api.as_("ada").delete("%s/schedules/%d" % (S, rows["Hourly"]["id"])).status_code in (200, 204)
    bootstrap.reset_factories()
    api.factory = bootstrap.get_session_factory()
    assert names(api) == sorted(n for n in NAMES if n != "Hourly")          # the marker keeps a deleted schedule deleted


def test_a_new_site_gets_the_defaults_too(api):
    r = api.as_("admin").post(S + "/sites", json={"name": "Second", "contentUrl": "second"})
    assert r.status_code in (200, 201), r.text
    with api.factory() as db:
        site = db.query(m.Site).filter_by(content_url="second").one()
        assert sorted(x.name for x in db.query(Schedule).filter_by(site_id=site.id)) == NAMES
