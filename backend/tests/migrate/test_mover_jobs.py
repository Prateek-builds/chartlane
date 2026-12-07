# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest
from fastapi.testclient import TestClient

from chartlane.migrate.mover import move_wave
from chartlane.migrate.chartlane_api import ChartLaneClient


@pytest.fixture
def sa_client(chartlane):
    """Tasks can only be assigned to other owners by a SITE administrator (M8), the dev server admin is not one: the migration
    account must be a site administrator (documented in the hand-over)."""
    r = chartlane.post("/api/server/users", json={"username": "migrator", "displayName": "Migrator", "email": "m@example.org",
                                              "password": "Migr4tor-pw-1", "siteRole": "SiteAdministratorCreator"})
    assert r.status_code == 201, r.text
    from chartlane.app import app
    c = TestClient(app, headers={"X-ChartLane-Client": "web"})
    assert c.post("/api/server/auth/signin", json={"username": "migrator", "password": "Migr4tor-pw-1"}).status_code == 200
    return ChartLaneClient(c)


@pytest.fixture
def mk(ctx_factory, sa_client):
    def make(**opts):
        ctx, wave = ctx_factory(**opts)
        ctx.chartlane = sa_client
        return ctx, wave
    return make


def schedules(chartlane):
    """Schedules the mover created: the site's seeded defaults (M8t) are left out."""
    from chartlane.jobs.default_schedules import DEFAULTS
    seeded = {d["name"] for d in DEFAULTS}
    return {s["name"]: s for s in chartlane.get("/api/server/schedules").json() if s["name"] not in seeded}


def tasks(chartlane, **q):
    return chartlane.get("/api/server/tasks", params=q).json()


def test_schedules_and_tasks_are_created_in_the_scheduler(mk, chartlane, sa_client):
    ctx, wave = mk(create_users=True)
    log = move_wave(ctx, wave)
    assert not [e for e in log if e["status"] == "error"], [e for e in log if e["status"] == "error"]
    sch = schedules(chartlane)
    assert set(sch) == {"Daily 05:00", "Weekly Monday"}
    d, w = sch["Daily 05:00"], sch["Weekly Monday"]
    assert (d["frequency"], d["timeOfDay"], d["timezone"], d["enabled"]) == ("daily", "05:00", "UTC", True)
    assert (w["frequency"], w["timeOfDay"], w["weekdays"]) == ("weekly", "07:00", [0])
    # the extract task of the published data source; the one on an embedded workbook extract is skipped
    ds_id = ctx.state.id_map("datasources")["d1"]
    ex = tasks(sa_client.http, kind="extract_refresh")
    assert len(ex) == 1 and ex[0]["targetId"] == ds_id and ex[0]["scheduleId"] == d["id"] and ex[0]["params"].get("mode", "full") == "full"
    assert any(e["step"] == "schedule" and e["status"] == "skipped" and "embedded" in e["detail"] for e in log)
    # the subscription: owner alice, view Overview, pdf, weekly schedule
    sub = tasks(sa_client.http, kind="subscription")
    assert len(sub) == 1
    alice = ctx.state.id_map("users")["u1"]
    assert sub[0]["ownerId"] == alice and sub[0]["targetId"] == ctx.state.id_map("workbooks")["w1"]
    assert sub[0]["params"]["view"] == "Overview" and sub[0]["params"]["format"] == "pdf" and sub[0]["params"]["subject"] == "Weekly overview"
    assert sub[0]["scheduleId"] == w["id"]
    assert ctx.state.id_map("schedules") == {"s1": d["id"], "s2": w["id"]}
    assert set(ctx.state.get("createdTasks")) == {"t1", "sub1"}


def test_second_run_creates_nothing_twice(mk, chartlane, sa_client):
    ctx, wave = mk(create_users=True)
    move_wave(ctx, wave)
    ctx2, wave2 = mk(create_users=True)
    log = move_wave(ctx2, wave2)
    assert not [e for e in log if e["status"] == "error"]
    assert len(schedules(chartlane)) == 2 and len(tasks(sa_client.http)) == 2


def test_dry_run_creates_no_schedules_or_tasks(mk, chartlane, sa_client):
    ctx, wave = mk(create_users=True, dry_run=True)
    log = move_wave(ctx, wave)
    assert {e["status"] for e in log if e["step"] in ("schedule", "subscription")} <= {"planned", "skipped"}
    assert schedules(chartlane) == {} and tasks(sa_client.http) == []


def test_subscriber_without_a_chartlane_user_is_pending(mk, chartlane, sa_client):
    ctx, wave = mk(create_users=False)
    log = move_wave(ctx, wave)
    assert tasks(sa_client.http, kind="subscription") == []
    assert any(e["step"] == "subscription" and e["status"] == "skipped" and "no ChartLane user" in e["detail"] for e in log)
    assert [p["tableau"]["id"] for p in ctx.state.get("pendingSubscriptions")] == ["sub1"]
    assert len(tasks(sa_client.http, kind="extract_refresh")) == 1                                        # the data source task does not need a user


def test_create_jobs_can_be_switched_off_and_timezone_is_an_option(mk, chartlane, sa_client):
    ctx, wave = mk(create_users=True, create_jobs=False)
    move_wave(ctx, wave)
    assert schedules(chartlane) == {} and ctx.state.get("schedules")                       # still stored in the state
    ctx2, wave2 = mk(create_users=True, timezone="Europe/London")
    move_wave(ctx2, wave2)
    assert {s["timezone"] for s in schedules(chartlane).values()} == {"Europe/London"}


@pytest.fixture
def incremental_source(source_site):
    source_site["extractTasks"][0]["type"] = "IncrementalRefresh"      # must happen before the inventory is collected (ctx_factory)
    return source_site


def test_incremental_task_without_a_key_becomes_full_with_a_note(incremental_source, mk, chartlane, sa_client):
    ctx, wave = mk(create_users=True)
    log = move_wave(ctx, wave)
    ex = tasks(sa_client.http, kind="extract_refresh")
    assert len(ex) == 1 and ex[0]["params"].get("mode", "full") == "full"
    assert any("incremental needs a key" in e["detail"] for e in log if e["step"] == "schedule")
