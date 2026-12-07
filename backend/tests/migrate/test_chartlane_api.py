# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import pytest

from chartlane.migrate.chartlane_api import ChartLaneClient, ChartLaneError


def content(name="W"):
    return {"chartlane": "0.1", "name": name, "datasources": [{"id": "ds1", "name": "D"}], "calcs": [], "parameters": [],
            "sheets": {"S1": {"datasource": "ds1", "columns": [], "rows": [], "marks": {"type": "bar"}}}, "dashboards": {}, "order": ["S1"]}


def test_ensure_project_chain_is_idempotent_and_sets_mode_on_the_leaf(chartlane_client):
    leaf = chartlane_client.ensure_project("Finance/Sales", "locked_to_project", "sales reports")
    assert chartlane_client.ensure_project("Finance/Sales") == leaf
    ps = {p["path"]: p for p in chartlane_client.projects()}
    assert set(ps) == {"Finance", "Finance/Sales"}
    assert ps["Finance/Sales"]["contentPermissions"] == "locked_to_project" and ps["Finance"]["contentPermissions"] == "managed_by_owner"
    assert ps["Finance/Sales"]["parentId"] == ps["Finance"]["id"] and ps["Finance/Sales"]["description"] == "sales reports"
    assert chartlane_client.ensure_project("Finance") == ps["Finance"]["id"]


def test_users_groups_and_members(chartlane_client):
    uid = chartlane_client.ensure_user("alice", "Alice A.", "alice@example.org", "Creator")
    assert chartlane_client.ensure_user("alice", "Alice A.", "alice@example.org", "Creator") == uid
    assert "alice" in [u["username"] for u in chartlane_client.users()]
    gid = chartlane_client.ensure_group("Analysts")
    assert chartlane_client.ensure_group("Analysts") == gid and gid in [g["id"] for g in chartlane_client.groups()]
    chartlane_client.set_group_members(gid, [uid])
    assert [m["id"] for m in chartlane_client.http.get("/api/server/groups/%d/members" % gid).json()] == [uid]


def test_publish_conflict_overwrite_and_datasource(chartlane_client):
    pid = chartlane_client.ensure_project("P")
    wb = chartlane_client.publish("workbook", pid, "W", content(), tags=["a"], description="d", comment="c")
    assert wb["name"] == "W" and wb["currentRevision"] == 1
    with pytest.raises(ChartLaneError) as e:
        chartlane_client.publish("workbook", pid, "W", content())
    assert e.value.status == 409
    again = chartlane_client.publish("workbook", pid, "W", content(), overwrite=True)
    assert again["id"] == wb["id"] and again["currentRevision"] == 2
    ds = chartlane_client.publish("datasource", pid, "DS", {"datasource": {"kind": "duckdb", "table": "t"}}, connectionType="duckdb")
    assert ds["name"] == "DS"
    chartlane_client.certify(ds["id"], True, "ok")
    assert chartlane_client.http.get("/api/server/datasources/%d" % ds["id"]).json().get("certified") in (True, 1)


def test_permissions_roundtrip_defaults_and_owner(chartlane_client):
    pid = chartlane_client.ensure_project("P")
    gid = chartlane_client.ensure_group("Analysts")
    uid = chartlane_client.ensure_user("bob", "Bob", "bob@example.org", "Explorer")
    rules = [{"granteeType": "group", "granteeId": gid, "capabilities": {"Read": "allow", "Write": "deny"}}]
    chartlane_client.set_permissions("projects", pid, rules)
    got = chartlane_client.http.get("/api/server/projects/%d/permissions" % pid).json()["rules"]
    assert got[0]["granteeId"] == gid and got[0]["capabilities"] == {"Read": "allow", "Write": "deny"}
    chartlane_client.set_default_permissions(pid, "workbooks", [{"granteeType": "user", "granteeId": uid, "capabilities": {"Read": "allow"}}])
    wb = chartlane_client.publish("workbook", pid, "W", content())
    chartlane_client.set_owner("workbook", wb["id"], uid)
    assert chartlane_client.http.get("/api/server/workbooks/%d" % wb["id"]).json()["ownerId"] == uid
    chartlane_client.set_project_owner(pid, uid)
    assert chartlane_client.http.get("/api/server/projects/%d" % pid).json()["ownerId"] == uid


def test_errors_raise_chartlane_error(chartlane_client):
    with pytest.raises(ChartLaneError) as e:
        chartlane_client.set_permissions("projects", 99999, [])
    assert e.value.status in (403, 404) and e.value.message
    with pytest.raises(ChartLaneError):
        chartlane_client.publish("workbook", 99999, "X", content())
