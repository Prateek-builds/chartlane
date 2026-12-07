# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from chartlane.migrate.inventory import collect_inventory
from chartlane.migrate.tableau_rest import TableauError


def test_inventory_shape_and_paths(tableau):
    inv = collect_inventory(tableau)
    assert inv["site"] == {"id": "site-1", "contentUrl": "analytics"}
    assert inv["counts"] == {"projects": 4, "workbooks": 8, "datasources": 2, "users": 4, "groups": 2, "views": 8 + 2 + 1 + 2 + 1 + 2 + 1 + 1}
    paths = {p["id"]: p["path"] for p in inv["projects"]}
    assert paths == {"p1": "Finance", "p2": "Finance/Sales", "p3": "Ops", "p4": "Archive"}
    assert inv["groups"][0] == {"id": "g1", "name": "Analysts", "userIds": ["u1", "u2"]}


def test_workbooks_carry_owner_views_usage_permissions(tableau):
    inv = collect_inventory(tableau)
    w1 = [w for w in inv["workbooks"] if w["id"] == "w1"][0]
    assert w1["projectPath"] == "Finance/Sales" and w1["ownerName"] == "alice"
    assert len(w1["views"]) == 8 and w1["viewCount"] == 120 + 80 + 60 + 40 + 10 + 5 + 2 + 300
    assert w1["permissions"][0]["granteeId"] == "u2"
    ds = [d for d in inv["datasources"] if d["id"] == "d1"][0]
    assert ds["projectPath"] == "Finance" and ds["ownerName"] == "alice" and ds["permissions"][0]["capabilities"]["Connect"] == "Allow"
    p1 = [p for p in inv["projects"] if p["id"] == "p1"][0]
    assert p1["permissions"][1]["capabilities"] == {"ProjectLeader": "Allow"}
    assert p1["defaultPermissions"]["workbooks"][0]["granteeId"] == "g1" and p1["defaultPermissions"]["datasources"] == []


def test_schedules_tasks_subscriptions_included(tableau):
    inv = collect_inventory(tableau)
    assert [s["id"] for s in inv["schedules"]] == ["s1", "s2"] and [t["id"] for t in inv["extractTasks"]] == ["t1", "t2"]
    assert inv["subscriptions"][0]["id"] == "sub1"


def test_without_permissions_and_usage(tableau):
    inv = collect_inventory(tableau, with_permissions=False, with_usage=False)
    w1 = [w for w in inv["workbooks"] if w["id"] == "w1"][0]
    assert w1["permissions"] == [] and w1["views"] == [] and w1["viewCount"] == 0
    assert all(p["permissions"] == [] and p["defaultPermissions"] == {"workbooks": [], "datasources": []} for p in inv["projects"])


def test_one_failing_call_does_not_abort(tableau, monkeypatch):
    orig = tableau.views

    def flaky(wid):
        if wid == "w2":
            raise TableauError(500, "boom")
        return orig(wid)
    monkeypatch.setattr(tableau, "views", flaky)
    inv = collect_inventory(tableau)
    w2 = [w for w in inv["workbooks"] if w["id"] == "w2"][0]
    assert w2["views"] == [] and w2["errors"] and "boom" in w2["errors"][0]
    assert [w for w in inv["workbooks"] if w["id"] == "w1"][0]["views"]
