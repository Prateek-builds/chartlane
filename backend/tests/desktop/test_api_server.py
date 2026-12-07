# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.desktop import api, api_server, keychain
from chartlane.desktop.server_client import ServerClient
from chartlane.desktop.state import DesktopState


class FakeServer:
    def __init__(self):
        self.calls = []
        self.errors = {}
        self.transport = httpx.MockTransport(self.handle)

    def handle(self, request):
        body = None
        if request.content:
            body = json.loads(request.content.decode("utf-8"))
        self.calls.append(
            {
                "method": request.method,
                "path": request.url.path,
                "params": dict(request.url.params),
                "json": body,
                "client_header": request.headers.get("x-chartlane-client"),
            }
        )

        error = self.errors.get(request.url.path)
        if error is not None:
            status, detail = error
            return httpx.Response(status, json={"detail": detail})

        path = request.url.path
        if path == "/api/server/auth/signin":
            return httpx.Response(
                200,
                json={
                    "me": {
                        "username": body["username"],
                        "site": body["site"],
                    }
                },
            )
        if path == "/api/server/auth/signout":
            return httpx.Response(204)
        if path == "/api/server/projects":
            return httpx.Response(200, json=[{"id": "p1", "name": "Project"}])
        if path == "/api/server/workbooks":
            return httpx.Response(200, json=[{"id": "wb-1", "name": "Workbook"}])
        if path == "/api/server/workbooks/wb-1/content":
            return httpx.Response(
                200, json={"id": "wb-1", "workbook": {"name": "Remote"}}
            )
        if path == "/api/server/workbooks/publish":
            return httpx.Response(200, json={"id": "wb-1", "version": 2})
        return httpx.Response(404, json={"detail": "unexpected request"})


@pytest.fixture
def desktop(tmp_path, monkeypatch):
    monkeypatch.setattr(keychain, "keyring", None)
    state = DesktopState(tmp_path)
    api.set_state(state)
    app = FastAPI()
    app.include_router(api.router)
    with TestClient(app) as client:
        yield client, state
    if state.client is not None:
        state.client.close()
    api.set_state(None)


def attach_server(state, fake):
    state.client = ServerClient("http://server.test", transport=fake.transport)
    state.server_info = {
        "url": "http://server.test",
        "user": "alice",
        "site": "default",
    }


def install_signin_transport(monkeypatch, fake):
    real_client = ServerClient
    monkeypatch.setattr(
        api_server,
        "ServerClient",
        lambda url: real_client(url, transport=fake.transport),
    )


def test_combined_router_includes_local_routes(desktop):
    client, _ = desktop
    response = client.get("/api/desktop/recents")
    assert response.status_code == 200
    assert response.json() == []


def test_signin_server_routes_publish_and_signout(desktop, monkeypatch):
    client, state = desktop
    fake = FakeServer()
    install_signin_transport(monkeypatch, fake)

    response = client.post(
        "/api/desktop/server/signin",
        json={
            "url": "http://server.test/",
            "user": "alice",
            "password": "test-only-password",
            "site": "default",
            "remember": True,
        },
    )
    assert response.status_code == 200
    assert response.json() == {"username": "alice", "site": "default"}
    assert state.server_info == {
        "url": "http://server.test",
        "user": "alice",
        "site": "default",
    }
    assert fake.calls[0]["client_header"] == "web"
    remembered = state.credentials.get("server:server.test")
    assert remembered == {
        "user": "alice",
        "password": "test-only-password",
        "site": "default",
    }

    response = client.get("/api/desktop/server/projects")
    assert response.status_code == 200
    assert response.json() == [{"id": "p1", "name": "Project"}]

    response = client.get(
        "/api/desktop/server/items",
        params={"kind": "workbooks", "projectId": "p1", "q": "sales"},
    )
    assert response.status_code == 200
    assert response.json()[0]["id"] == "wb-1"
    assert fake.calls[-1]["params"] == {"projectId": "p1", "q": "sales"}

    response = client.post(
        "/api/desktop/server/open",
        json={"kind": "workbooks", "id": "wb-1"},
    )
    assert response.status_code == 200
    assert response.json()["workbook"] == {"name": "Remote"}

    workbook = {
        "name": "Local",
        "datasources": [
            {
                "name": "Orders",
                "path": "/tmp/orders.parquet",
                "credentials": {"user": "bob", "password": "db-test-secret"},
            }
        ],
    }
    response = client.post(
        "/api/desktop/server/publish",
        json={
            "kind": "workbooks",
            "projectId": "p1",
            "name": "Published",
            "workbook": workbook,
            "overwrite": True,
            "extractMode": "extract",
            "embedCredentials": True,
            "description": "Description",
            "tags": ["beta"],
        },
    )
    assert response.status_code == 200
    assert response.json()["id"] == "wb-1"
    assert response.json()["version"] == 2
    assert len(response.json()["warnings"]) == 1
    assert "Orders" in response.json()["warnings"][0]

    published = fake.calls[-1]["json"]
    assert published["projectId"] == "p1"
    assert published["overwrite"] is True
    assert published["tags"] == ["beta"]
    datasource = published["content"]["datasources"][0]
    assert datasource["path"] == {"local": False}
    assert datasource["needsUpload"] is True
    assert datasource["secretRef"] == {"prompt": True}
    assert "password" not in datasource["credentials"]
    assert workbook["datasources"][0]["path"] == "/tmp/orders.parquet"
    assert "password" in workbook["datasources"][0]["credentials"]

    response = client.post("/api/desktop/server/signout")
    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert state.client is None
    assert state.server_info is None

    response = client.get("/api/desktop/server/projects")
    assert response.status_code == 409
    assert response.json() == {"detail": "not signed in"}


def test_server_errors_are_passed_through_and_input_is_validated(desktop):
    client, state = desktop
    fake = FakeServer()
    attach_server(state, fake)

    fake.errors["/api/server/projects"] = (401, "session expired")
    response = client.get("/api/desktop/server/projects")
    assert response.status_code == 401
    assert response.json() == {"detail": "session expired"}

    fake.errors["/api/server/workbooks/publish"] = (409, "name exists")
    publish_body = {
        "kind": "workbooks",
        "projectId": "p1",
        "name": "Published",
        "workbook": {},
        "extractMode": "live",
    }
    response = client.post("/api/desktop/server/publish", json=publish_body)
    assert response.status_code == 409
    assert response.json() == {"detail": "name exists"}

    response = client.post(
        "/api/desktop/server/open", json={"kind": "invalid", "id": "wb-1"}
    )
    assert response.status_code == 400

    invalid_mode = dict(publish_body)
    invalid_mode["extractMode"] = "invalid"
    response = client.post("/api/desktop/server/publish", json=invalid_mode)
    assert response.status_code == 400


def test_signin_failure_does_not_create_a_session(desktop, monkeypatch):
    client, state = desktop
    fake = FakeServer()
    fake.errors["/api/server/auth/signin"] = (401, "invalid credentials")
    install_signin_transport(monkeypatch, fake)

    response = client.post(
        "/api/desktop/server/signin",
        json={
            "url": "http://server.test",
            "user": "alice",
            "password": "test-only-password",
        },
    )
    assert response.status_code == 401
    assert response.json() == {"detail": "invalid credentials"}
    assert state.client is None
    assert state.server_info is None


def test_signed_out_and_offline_errors(desktop):
    client, state = desktop

    response = client.get("/api/desktop/server/projects")
    assert response.status_code == 409
    assert response.json() == {"detail": "not signed in"}
    response = client.post("/api/desktop/server/signout")
    assert response.status_code == 409

    fake = FakeServer()
    attach_server(state, fake)
    state.offline = True

    response = client.get("/api/desktop/server/projects")
    assert response.status_code == 503
    assert response.json() == {"detail": "offline"}
    response = client.post(
        "/api/desktop/server/signin",
        json={
            "url": "http://server.test",
            "user": "alice",
            "password": "test-only-password",
        },
    )
    assert response.status_code == 503
    assert response.json() == {"detail": "offline"}
    response = client.post("/api/desktop/server/signout")
    assert response.status_code == 503
    assert state.client is not None
