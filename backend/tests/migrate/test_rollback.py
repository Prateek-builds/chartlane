# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.migrate.mover import move_wave
from chartlane.migrate.rollback import rollback_wave


def items(chartlane):
    return ({i["name"] for i in chartlane.get("/api/server/workbooks?limit=100").json()["items"]},
            {i["name"] for i in chartlane.get("/api/server/datasources").json()["items"]})


def test_without_confirm_nothing_is_deleted(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    log = rollback_wave(ctx, wave, confirm=False)
    assert log and {e["status"] for e in log} == {"planned"} and all(e["step"] == "rollback" for e in log)
    assert len(items(chartlane)[0]) == 6 and len(ctx.state.id_map("workbooks")) == 6


def test_confirmed_rollback_deletes_items_clears_ids_and_keeps_projects_and_users(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    log = rollback_wave(ctx, wave, confirm=True)
    assert {e["status"] for e in log} == {"done"} and len(log) == 7
    assert items(chartlane) == (set(), set())
    assert ctx.state.id_map("workbooks") == {} and ctx.state.id_map("datasources") == {}
    assert len(chartlane.get("/api/server/projects").json()) == 4 and len(chartlane.get("/api/server/users").json()) >= 4
    assert ctx.state.id_map("projects") and ctx.state.id_map("users")
    assert ctx.state.get("moves")[-1]["step"] == "rollback"


def test_move_again_after_rollback_creates_fresh_items(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    rollback_wave(ctx, wave, confirm=True)
    log = move_wave(ctx, wave)
    assert not [e for e in log if e["status"] == "error"] and len(items(chartlane)[0]) == 6


def test_missing_items_are_skipped_not_errors(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    chartlane.delete("/api/server/workbooks/%d" % ctx.state.id_map("workbooks")["w1"])
    log = rollback_wave(ctx, wave, confirm=True)
    assert [e["status"] for e in log if e["name"] == "Retail Exasol"] == ["skipped"]
    assert not [e for e in log if e["status"] == "error"]
