# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.migrate.mover import move_wave
from chartlane.migrate.verify import verify_wave


def moved(ctx_factory):
    ctx, wave = ctx_factory(create_users=True)
    move_wave(ctx, wave)
    return ctx, wave


def test_everything_moved_verifies_ok(ctx_factory):
    ctx, wave = moved(ctx_factory)
    out = verify_wave(ctx, wave)
    assert set(out["workbooks"]) == {"w1", "w2", "w3", "w5", "w6", "w7"} and set(out["datasources"]) == {"d1"}
    assert all(v == {"status": "ok", "problems": []} for v in out["workbooks"].values()), out
    assert out["datasources"]["d1"] == {"status": "ok", "problems": []}
    assert out["summary"] == {"ok": 7, "mismatch": 0, "missing": 0}


def test_a_deleted_workbook_is_missing_and_a_renamed_view_is_a_mismatch(ctx_factory, chartlane):
    ctx, wave = moved(ctx_factory)
    chartlane.delete("/api/server/workbooks/%d" % ctx.state.id_map("workbooks")["w3"])
    wid = ctx.state.id_map("workbooks")["w1"]
    c = chartlane.get("/api/server/workbooks/%d/content" % wid).json()
    c["sheets"]["Renamed"] = c["sheets"].pop("Monthly Trend")
    c["order"] = [("Renamed" if n == "Monthly Trend" else n) for n in c["order"]]
    assert chartlane.put("/api/server/workbooks/%d/content" % wid, json={"content": c, "comment": "tamper"}).status_code in (200, 201)
    out = verify_wave(ctx, wave)
    assert out["workbooks"]["w3"]["status"] == "missing"
    assert out["workbooks"]["w1"]["status"] == "mismatch" and any("Monthly Trend" in p for p in out["workbooks"]["w1"]["problems"])
    assert out["summary"] == {"ok": 5, "mismatch": 1, "missing": 1}


def test_not_moved_items_are_missing_and_owner_and_project_are_checked(ctx_factory, chartlane):
    ctx, wave = ctx_factory(create_users=True)
    assert verify_wave(ctx, wave)["summary"] == {"ok": 0, "mismatch": 0, "missing": 7}        # nothing moved yet
    move_wave(ctx, wave)
    wid = ctx.state.id_map("workbooks")["w2"]
    other = ctx.chartlane.ensure_project("Elsewhere")
    assert chartlane.post("/api/server/workbooks/%d/move" % wid, json={"projectId": other}).status_code == 200
    out = verify_wave(ctx, wave)
    assert out["workbooks"]["w2"]["status"] == "mismatch" and any("project" in p for p in out["workbooks"]["w2"]["problems"])
