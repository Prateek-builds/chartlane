# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

import httpx
import pytest

from chartlane.desktop.server_client import ServerClient, ServerError
from chartlane.desktop.server_extras import (
    build_rules,
    list_groups,
    list_users,
    put_permissions,
)


@pytest.fixture(autouse=True)
def isolated_chartlane_home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    return tmp_path


def test_list_groups_and_users():
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.path == "/api/server/groups":
            return httpx.Response(
                200, json=[{"id": "g1", "name": "All Users"}]
            )
        if request.url.path == "/api/server/users":
            return httpx.Response(200, json=[{"id": "u1", "name": "Ada"}])
        return httpx.Response(404, json={"detail": "unexpected path"})

    transport = httpx.MockTransport(handler)
    with ServerClient("https://server.example", transport=transport) as client:
        assert list_groups(client) == [{"id": "g1", "name": "All Users"}]
        assert list_users(client) == [{"id": "u1", "name": "Ada"}]

    assert [request.method for request in requests] == ["GET", "GET"]
    assert all(
        request.headers["X-ChartLane-Client"] == "web" for request in requests
    )


@pytest.mark.parametrize("kind", ["workbooks", "datasources"])
def test_put_permissions_sends_rules(kind):
    captured = {}
    rules = [{"granteeType": "group", "granteeId": "g1", "capabilities": {}}]

    def handler(request):
        captured["method"] = request.method
        captured["path"] = request.url.path
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(200, json={"updated": True})

    transport = httpx.MockTransport(handler)
    with ServerClient("https://server.example", transport=transport) as client:
        result = put_permissions(client, kind, "item 1", rules)

    assert result == {"updated": True}
    assert captured["method"] == "PUT"
    assert captured["path"] == "/api/server/{}/item 1/permissions".format(kind)
    assert captured["body"] == {"rules": rules}


def test_put_permissions_allows_project_inheritance_and_empty_rules():
    bodies = []

    def handler(request):
        bodies.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(204)

    transport = httpx.MockTransport(handler)
    with ServerClient("https://server.example", transport=transport) as client:
        assert put_permissions(client, "workbooks", "w1", None) is None
        assert put_permissions(client, "workbooks", "w1", []) is None

    assert bodies == [{"rules": None}, {"rules": []}]


def test_put_permissions_rejects_unknown_kind_without_requesting():
    called = False

    def handler(request):
        nonlocal called
        called = True
        return httpx.Response(500)

    transport = httpx.MockTransport(handler)
    with ServerClient("https://server.example", transport=transport) as client:
        with pytest.raises(ValueError, match="kind"):
            put_permissions(client, "projects", "p1", [])

    assert not called


def test_server_errors_are_preserved():
    def handler(request):
        return httpx.Response(403, json={"detail": "permission denied"})

    transport = httpx.MockTransport(handler)
    with ServerClient("https://server.example", transport=transport) as client:
        with pytest.raises(ServerError) as caught:
            list_groups(client)

    assert caught.value.status == 403
    assert caught.value.message == "permission denied"


def test_build_rules_project_and_owner_only():
    groups = [{"id": "g1", "name": "All Users"}]

    assert build_rules("project", "workbooks", groups) is None
    assert build_rules("owner_only", "datasources", groups) == []
    assert build_rules(
        "owner_only", "datasources", groups, owner_id="owner-1"
    ) == []


def test_build_rules_all_users_view_for_datasources():
    groups = [
        {"id": "g-other", "name": "Analysts"},
        {"id": "g-all", "name": "All Users"},
    ]

    assert build_rules("all_users_view", "datasources", groups) == [
        {
            "granteeType": "group",
            "granteeId": "g-all",
            "capabilities": {"Read": "allow", "Connect": "allow"},
        }
    ]


def test_build_rules_all_users_view_for_workbooks():
    rules = build_rules(
        "all_users_view",
        "workbooks",
        [{"id": "g-all", "name": "All Users"}],
        owner_id="u-owner",
    )

    assert rules == [
        {
            "granteeType": "group",
            "granteeId": "g-all",
            "capabilities": {
                "Read": "allow",
                "Filter": "allow",
                "ViewComments": "allow",
            },
        }
    ]


def test_build_rules_requires_all_users_group():
    with pytest.raises(ValueError, match="All Users"):
        build_rules(
            "all_users_view",
            "workbooks",
            [{"id": "g1", "name": "Analysts"}],
        )


def test_build_rules_rejects_unknown_presets_and_kinds():
    groups = [{"id": "g-all", "name": "All Users"}]

    with pytest.raises(ValueError, match="preset"):
        build_rules("everyone_can_edit", "workbooks", groups)
    with pytest.raises(ValueError, match="kind"):
        build_rules("all_users_view", "projects", groups)
