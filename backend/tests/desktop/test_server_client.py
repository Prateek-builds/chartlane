# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

import httpx
import pytest

from chartlane.desktop.server_client import ServerClient, ServerError, normalize_url


@pytest.fixture
def client_factory():
    clients = []

    def factory(handler, url="chartlane.corp.example/"):
        client = ServerClient(url, transport=httpx.MockTransport(handler))
        clients.append(client)
        return client

    yield factory
    for client in clients:
        client.close()


@pytest.mark.parametrize(
    "value,expected",
    [
        ("chartlane.corp.example/", "https://chartlane.corp.example"),
        ("http://localhost:8080/", "http://localhost:8080"),
        ("https://chartlane.corp.example///", "https://chartlane.corp.example"),
        ("  https://chartlane.corp.example/path/  ", "https://chartlane.corp.example/path"),
        ("HTTP://chartlane.corp.example/", "HTTP://chartlane.corp.example"),
    ],
)
def test_normalize_url(value, expected):
    assert normalize_url(value) == expected


@pytest.mark.parametrize("value", ["", "   ", "ftp://chartlane.corp.example"])
def test_normalize_url_rejects_invalid_values(value):
    with pytest.raises(ValueError):
        normalize_url(value)


def test_signin_posts_credentials_returns_me_and_stores_cookie(client_factory):
    seen = {}

    def handler(request):
        seen["request"] = request
        return httpx.Response(
            200,
            json={"me": {"id": "u1", "username": "ada"}, "site": "default"},
            headers={"Set-Cookie": "chartlane_session=fake-session; Path=/; HttpOnly"},
        )

    client = client_factory(handler)
    assert client.signin("ada", "not-a-real-password") == {
        "id": "u1",
        "username": "ada",
    }
    request = seen["request"]
    assert request.method == "POST"
    assert request.url.path == "/api/server/auth/signin"
    assert request.headers["X-ChartLane-Client"] == "web"
    assert json.loads(request.content) == {
        "username": "ada",
        "password": "not-a-real-password",
        "site": "default",
    }
    assert client.base_url == "https://chartlane.corp.example"
    assert client.export_session()["cookies"] == {
        "chartlane_session": "fake-session"
    }
    assert client._client.timeout.connect == 30.0


def test_signin_also_accepts_an_unwrapped_me_payload(client_factory):
    def handler(request):
        assert json.loads(request.content)["site"] == "engineering"
        return httpx.Response(200, json={"id": "u2", "name": "Grace"})

    client = client_factory(handler)
    assert client.signin("grace", "fake", site="engineering") == {
        "id": "u2",
        "name": "Grace",
    }


def test_me_providers_and_signout_use_expected_endpoints(client_factory):
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.path == "/api/server/auth/me":
            return httpx.Response(200, json={"id": "u1"})
        if request.url.path == "/api/server/auth/providers":
            return httpx.Response(200, json={"providers": ["local"]})
        if request.url.path == "/api/server/auth/signout":
            return httpx.Response(204)
        return httpx.Response(404, text="unexpected path")

    client = client_factory(handler)
    assert client.me() == {"id": "u1"}
    assert client.providers() == {"providers": ["local"]}
    assert client.signout() is None
    assert [(call.method, call.url.path) for call in calls] == [
        ("GET", "/api/server/auth/me"),
        ("GET", "/api/server/auth/providers"),
        ("POST", "/api/server/auth/signout"),
    ]
    assert all(call.headers["X-ChartLane-Client"] == "web" for call in calls)


@pytest.mark.parametrize(
    "status,response_kwargs,expected_message",
    [
        (401, {"json": {"detail": "credentials rejected"}}, "credentials rejected"),
        (500, {"text": "backend broken"}, "backend broken"),
        (503, {"content": b""}, ""),
    ],
)
def test_non_2xx_responses_raise_server_error(
    client_factory, status, response_kwargs, expected_message
):
    def handler(request):
        return httpx.Response(status, **response_kwargs)

    client = client_factory(handler)
    with pytest.raises(ServerError) as caught:
        client.projects()
    assert caught.value.status == status
    assert caught.value.message == expected_message
    assert str(caught.value) == expected_message
    assert caught.value.conflict is False


def test_projects_and_list_items_pass_filters(client_factory):
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.path == "/api/server/projects":
            return httpx.Response(200, json=[{"id": "p1", "name": "Analytics"}])
        return httpx.Response(200, json=[{"id": "item1"}])

    client = client_factory(handler)
    assert client.projects() == [{"id": "p1", "name": "Analytics"}]
    assert client.list_items("workbooks") == [{"id": "item1"}]
    assert client.list_items(
        "datasources", project_id="p1", query="sales"
    ) == [{"id": "item1"}]

    assert calls[0].url.path == "/api/server/projects"
    assert calls[1].url.path == "/api/server/workbooks"
    assert dict(calls[1].url.params) == {}
    assert calls[2].url.path == "/api/server/datasources"
    assert dict(calls[2].url.params) == {"projectId": "p1", "q": "sales"}
    assert all(call.method == "GET" for call in calls)


def test_publish_sends_complete_default_and_custom_bodies(client_factory):
    bodies = []
    paths = []

    def handler(request):
        bodies.append(json.loads(request.content))
        paths.append(request.url.path)
        return httpx.Response(201, json={"id": "published", "version": 1})

    client = client_factory(handler)
    result = client.publish("workbooks", "p1", "Sales", {"sheets": []})
    assert result == {"id": "published", "version": 1}
    client.publish(
        "datasources",
        "p2",
        "Warehouse",
        {"connection": {}},
        overwrite=True,
        description="Curated data",
        tags=["finance", "certified"],
        comment="Update extract",
        connection_type="postgres",
    )

    assert bodies[0] == {
        "projectId": "p1",
        "name": "Sales",
        "content": {"sheets": []},
        "overwrite": False,
        "description": "",
        "tags": [],
        "comment": "",
        "connectionType": "",
    }
    assert bodies[1] == {
        "projectId": "p2",
        "name": "Warehouse",
        "content": {"connection": {}},
        "overwrite": True,
        "description": "Curated data",
        "tags": ["finance", "certified"],
        "comment": "Update extract",
        "connectionType": "postgres",
    }
    assert paths == [
        "/api/server/workbooks/publish",
        "/api/server/datasources/publish",
    ]


def test_publish_conflict_has_conflict_flag(client_factory):
    def handler(request):
        return httpx.Response(409, json={"detail": "name already exists"})

    client = client_factory(handler)
    with pytest.raises(ServerError) as caught:
        client.publish("workbooks", "p1", "Sales", {})
    assert caught.value.status == 409
    assert caught.value.message == "name already exists"
    assert caught.value.conflict is True


def test_get_content_uses_kind_and_item_id(client_factory):
    seen = {}

    def handler(request):
        seen["request"] = request
        return httpx.Response(200, json={"workbook": {"sheets": [1]}})

    client = client_factory(handler)
    assert client.get_content("workbooks", "wb-1") == {
        "workbook": {"sheets": [1]}
    }
    request = seen["request"]
    assert request.method == "GET"
    assert request.url.path == "/api/server/workbooks/wb-1/content"


def test_invalid_item_kinds_are_rejected_without_http(client_factory):
    def handler(request):
        pytest.fail("invalid kinds must not result in an HTTP request")

    client = client_factory(handler)
    with pytest.raises(ValueError):
        client.list_items("users")
    with pytest.raises(ValueError):
        client.publish("users", "p1", "name", {})
    with pytest.raises(ValueError):
        client.get_content("users", "u1")


def test_session_round_trip_is_json_serializable_and_restores_cookie(
    client_factory, tmp_path
):
    def signin_handler(request):
        return httpx.Response(
            200,
            json={"me": {"id": "u1"}},
            headers={"Set-Cookie": "chartlane_session=fake-cookie; Path=/; HttpOnly"},
        )

    client = client_factory(signin_handler)
    client.signin("ada", "fake")
    session_path = tmp_path / "session.json"
    session_path.write_text(json.dumps(client.export_session()), encoding="utf-8")
    restored_data = json.loads(session_path.read_text(encoding="utf-8"))
    assert restored_data == {
        "base_url": "https://chartlane.corp.example",
        "cookies": {"chartlane_session": "fake-cookie"},
    }

    seen = {}

    def me_handler(request):
        seen["request"] = request
        return httpx.Response(200, json={"id": "u1", "name": "Ada"})

    transport = httpx.MockTransport(me_handler)
    with ServerClient.from_session(restored_data, transport=transport) as restored:
        assert restored.base_url == "https://chartlane.corp.example"
        assert restored.me() == {"id": "u1", "name": "Ada"}

    request = seen["request"]
    assert request.url.host == "chartlane.corp.example"
    assert request.headers["X-ChartLane-Client"] == "web"
    assert "chartlane_session=fake-cookie" in request.headers.get("Cookie", "")
