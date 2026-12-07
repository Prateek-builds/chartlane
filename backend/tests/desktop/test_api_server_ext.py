# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import base64
import hashlib
import json
from pathlib import Path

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
        self.groups = [{"id": "group-all", "name": "All Users"}]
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
        if path == "/api/server/workbooks/publish":
            return httpx.Response(200, json={"id": "wb-new", "version": 3})
        if path == "/api/server/groups":
            return httpx.Response(200, json=self.groups)
        if path == "/api/server/workbooks/wb-new/permissions":
            return httpx.Response(200, json={"ok": True})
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


def publish_body(workbook=None, **updates):
    body = {
        "kind": "workbooks",
        "projectId": "p1",
        "name": "Published",
        "workbook": workbook
        if workbook is not None
        else {"name": "Local", "datasources": []},
    }
    body.update(updates)
    return body


def test_publish_applies_all_users_view_permissions(desktop):
    client, state = desktop
    fake = FakeServer()
    attach_server(state, fake)

    response = client.post(
        "/api/desktop/server/publish",
        json=publish_body(permissions="all_users_view"),
    )

    assert response.status_code == 200
    assert response.json() == {
        "id": "wb-new",
        "version": 3,
        "warnings": [],
    }
    assert [call["path"] for call in fake.calls] == [
        "/api/server/workbooks/publish",
        "/api/server/groups",
        "/api/server/workbooks/wb-new/permissions",
    ]

    permission_call = fake.calls[-1]
    assert permission_call["method"] == "PUT"
    assert permission_call["json"] == {
        "rules": [
            {
                "granteeType": "group",
                "granteeId": "group-all",
                "capabilities": {
                    "Read": "allow",
                    "Filter": "allow",
                    "ViewComments": "allow",
                },
            }
        ]
    }
    assert "permissions" not in fake.calls[0]["json"]


def test_permission_server_failure_only_adds_a_warning(desktop):
    client, state = desktop
    fake = FakeServer()
    fake.errors["/api/server/workbooks/wb-new/permissions"] = (
        500,
        "permission storage unavailable",
    )
    attach_server(state, fake)

    response = client.post(
        "/api/desktop/server/publish",
        json=publish_body(permissions="owner_only"),
    )

    assert response.status_code == 200
    assert response.json()["id"] == "wb-new"
    assert response.json()["version"] == 3
    assert response.json()["warnings"] == [
        "could not set permissions: permission storage unavailable"
    ]
    assert fake.calls[-1]["path"] == (
        "/api/server/workbooks/wb-new/permissions"
    )
    assert fake.calls[-1]["json"] == {"rules": []}


def test_invalid_permission_preset_warns_after_successful_publish(desktop):
    client, state = desktop
    fake = FakeServer()
    attach_server(state, fake)

    response = client.post(
        "/api/desktop/server/publish",
        json=publish_body(permissions="not-a-preset"),
    )

    assert response.status_code == 200
    assert response.json()["id"] == "wb-new"
    warnings = response.json()["warnings"]
    assert len(warnings) == 1
    assert "unknown permission preset: not-a-preset" in warnings[0]
    assert [call["path"] for call in fake.calls] == [
        "/api/server/workbooks/publish",
        "/api/server/groups",
    ]


def test_publish_attaches_external_files_and_warnings(
    desktop, tmp_path, monkeypatch
):
    client, state = desktop
    fake = FakeServer()
    attach_server(state, fake)

    parquet_data = b"parquet-test-data"
    parquet_path = tmp_path / "ds-1.parquet"
    parquet_path.write_bytes(parquet_data)
    missing_path = tmp_path / "missing.parquet"
    seen = {}

    def fake_collect_extracts(workbook, tempdir):
        seen["workbook"] = workbook
        seen["tempdir"] = tempdir
        assert Path(tempdir).is_dir()
        return {
            "ds-1.parquet": str(parquet_path),
            "missing.parquet": str(missing_path),
        }

    monkeypatch.setattr(
        api_server.extract_pack,
        "collect_extracts",
        fake_collect_extracts,
    )
    workbook = {
        "name": "Local",
        "datasources": [{"id": "ds-1", "name": "Orders"}],
    }

    response = client.post(
        "/api/desktop/server/publish",
        json=publish_body(workbook=workbook, includeExternalFiles=True),
    )

    assert response.status_code == 200
    assert response.json()["warnings"] == ["missing.parquet is missing"]
    assert seen["workbook"] == workbook
    assert not Path(seen["tempdir"]).exists()

    published = fake.calls[0]["json"]
    external = published["content"]["externalFiles"]
    assert len(external) == 1
    entry = external[0]
    assert entry["name"] == "ds-1.parquet"
    assert entry["size"] == len(parquet_data)
    assert entry["sha256"] == hashlib.sha256(parquet_data).hexdigest()
    assert base64.b64decode(entry["base64"]) == parquet_data
