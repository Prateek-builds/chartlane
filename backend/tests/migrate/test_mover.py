# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

import pytest

from chartlane.migrate.mover import move_wave
from chartlane.migrate.chartlane_api import ChartLaneError


def chartlane_items(chartlane, kind):
    return {i["name"]: i for i in chartlane.get("/api/server/%s?limit=100" % kind).json()["items"]} if kind == "workbooks" else \
        {i["name"]: i for i in chartlane.get("/api/server/%s" % kind).json()["items"]}


def by_step(log, step):
    return [e for e in log if e["step"] == step]


def test_full_move_with_users_created(ctx_factory, chartlane, chartlane_client):
    ctx, wave = ctx_factory(create_users=True)
    log = move_wave(ctx, wave)
    assert all(e["status"] in ("done", "skipped") for e in log), [e for e in log if e["status"] == "error"]
    # projects
    ps = {p["path"].replace(" / ", "/"): p for p in chartlane.get("/api/server/projects").json()}
    assert set(ps) == {"Archive", "Finance", "Finance/Sales", "Ops"} and ps["Finance/Sales"]["contentPermissions"] == "locked_to_project"
    # data source: published, certified, engine description inside
    ds = chartlane_items(chartlane, "datasources")["Shared Sales"]
    assert ds["projectPath"] == "Finance"
    rev = chartlane.get("/api/server/datasources/%d/content" % ds["id"]).json()
    assert rev["datasource"]["kind"] == "exasol" and "custom_sql" in rev["datasource"] and rev["importer"]["name"] == "SharedSales"
    # workbooks: 6 moved, the red ones are not
    wbs = chartlane_items(chartlane, "workbooks")
    assert set(wbs) == {"Retail Exasol", "Trino Revenue", "MySQL Orders", "Published Consumer", "Extract Sales", "Old Archive"}
    assert wbs["Retail Exasol"]["projectPath"].replace(" / ", "/") == "Finance/Sales" and wbs["Retail Exasol"]["tags"] == ["sales"]
    pc = chartlane.get("/api/server/workbooks/%d/content" % wbs["Published Consumer"]["id"]).json()
    assert pc["datasources"][0]["published"] == {"id": ds["id"], "name": "SharedSales"}
    # users, owners
    users = {u["username"]: u["id"] for u in chartlane.get("/api/server/users").json()}
    assert {"alice", "bob", "carol", "dave"} <= set(users)
    assert wbs["Retail Exasol"]["ownerId"] == users["alice"] and wbs["Trino Revenue"]["ownerId"] == users["bob"]
    assert ds["ownerId"] == users["alice"]
    # groups and members
    gs = {g["name"]: g["id"] for g in chartlane.get("/api/server/groups").json()}
    assert {"Analysts", "Finance"} <= set(gs)
    # permissions: project rules mapped (user carol -> ProjectLeader), unmapped grantee dropped, locked project items skipped
    fin = ps["Finance"]["id"]
    rules = chartlane.get("/api/server/projects/%d/permissions" % fin).json()["rules"]
    mapped = {(r["granteeType"], r["granteeId"]): r["capabilities"] for r in rules}
    assert mapped[("group", gs["Analysts"])] == {"Read": "allow", "Write": "deny"} and mapped[("user", users["carol"])] == {"ProjectLeader": "allow"}
    w5 = chartlane.get("/api/server/workbooks/%d/permissions" % wbs["Published Consumer"]["id"]).json()["rules"]
    assert any(r["granteeId"] == users["bob"] and r["capabilities"].get("Read") == "allow" for r in w5)
    skipped = [e for e in by_step(log, "permissions") if e["status"] == "skipped"]
    assert any("u99" in e["detail"] or "no ChartLane" in e["detail"] for e in skipped)               # unmapped grantee
    assert any(e["name"] == "Retail Exasol" and "locked" in e["detail"] for e in skipped)       # item in a locked project


def test_state_records_ids_and_schedules(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    s = ctx.state
    idm = {k: s.id_map(k) for k in ("projects", "workbooks", "datasources", "users", "groups")}
    assert set(idm["workbooks"]) == {"w1", "w2", "w3", "w5", "w6", "w7"} and set(idm["datasources"]) == {"d1"}
    assert set(idm["projects"]) == {"p1", "p2", "p3", "p4"} and set(idm["users"]) == {"u1", "u2", "u3", "u4"} and set(idm["groups"]) == {"g1", "g2"}
    assert [x["tableau"]["id"] for x in s.get("schedules")] == ["s1", "s2"]
    tasks = {x["tableau"]["id"]: x for x in s.get("extractTasks")}
    assert tasks["t1"]["chartlaneDatasourceId"] == idm["datasources"]["d1"] and tasks["t2"]["chartlaneWorkbookId"] == idm["workbooks"]["w6"]
    sub = s.get("subscriptions")[0]
    assert sub["tableau"]["id"] == "sub1" and sub["chartlaneWorkbookId"] == idm["workbooks"]["w1"] and sub["chartlaneViewName"] == "Overview"
    assert sub["chartlaneUserId"] == idm["users"]["u1"]
    assert s.get("pendingOwners", []) == []


def test_without_create_users_owners_are_pending_and_grantees_skipped(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=False)
    log = move_wave(ctx, wave)
    assert not [e for e in log if e["status"] == "error"]
    assert any(e["step"] == "principals" and e["status"] == "skipped" and "no ChartLane user" in e["detail"] for e in log)
    pend = ctx.state.get("pendingOwners")
    assert {(p["kind"], p["tableauOwner"]) for p in pend} >= {("workbook", "u1"), ("workbook", "u2"), ("datasource", "u1")}
    admin = chartlane.get("/api/server/auth/me").json()["user"]["id"]
    wbs = chartlane_items(chartlane, "workbooks")
    assert wbs["Retail Exasol"]["ownerId"] == admin
    assert ctx.state.get("subscriptions")[0].get("chartlaneUserId") is None


def test_dry_run_changes_nothing(ctx_factory, chartlane):
    ctx, wave = ctx_factory(dry_run=True, create_users=True)
    log = move_wave(ctx, wave)
    assert log and {e["status"] for e in log} <= {"planned", "skipped"}
    assert {e["step"] for e in log} >= {"projects", "principals", "datasource", "workbook"}
    assert chartlane.get("/api/server/projects").json() == [] and ctx.state.id_map("workbooks") == {}
    assert chartlane.get("/api/server/workbooks?limit=100").json()["items"] == []
    assert not ctx.state.get("schedules")


def test_second_run_overwrites_without_duplicates(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    ctx2, wave2 = ctx_factory(create_users=True)
    log = move_wave(ctx2, wave2)
    assert not [e for e in log if e["status"] == "error"]
    wbs = chartlane_items(chartlane, "workbooks")
    assert len(wbs) == 6 and wbs["Retail Exasol"]["currentRevision"] == 2
    assert len(chartlane.get("/api/server/projects").json()) == 4 and len(chartlane_items(chartlane, "datasources")) == 1


def test_one_failing_publish_does_not_stop_the_wave(ctx_factory, chartlane, monkeypatch):
    ctx, wave = ctx_factory(create_users=True)
    orig = ctx.chartlane.publish

    def flaky(kind, project_id, name, content, **kw):
        if name == "Trino Revenue":
            raise ChartLaneError(422, "bad content")
        return orig(kind, project_id, name, content, **kw)
    monkeypatch.setattr(ctx.chartlane, "publish", flaky)
    log = move_wave(ctx, wave)
    errs = [e for e in log if e["status"] == "error"]
    assert len(errs) == 1 and errs[0]["name"] == "Trino Revenue" and "bad content" in errs[0]["detail"] and errs[0]["step"] == "workbook"
    assert "Trino Revenue" not in chartlane_items(chartlane, "workbooks") and len(chartlane_items(chartlane, "workbooks")) == 5
    assert "w2" not in ctx.state.id_map("workbooks")


def test_log_entries_are_complete_and_stored(ctx_factory):
    ctx, wave = ctx_factory(create_users=True)
    log = move_wave(ctx, wave)
    for e in log:
        assert set(e) == {"step", "kind", "name", "status", "detail", "tableauId", "chartlaneId"}
    assert ctx.state.get("moves")[-len(log):] == log
