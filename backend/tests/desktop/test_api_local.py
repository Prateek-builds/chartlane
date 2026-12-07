# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import sys
import types
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.desktop import api_local, keychain
from chartlane.desktop.keychain import CredentialStore
from chartlane.desktop.recents import RecentFiles
from chartlane.desktop.state import set_state


PREFIX = "/api/desktop"


@pytest.fixture
def desktop(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setattr(keychain, "keyring", None)
    state = SimpleNamespace(
        home=str(home),
        recents=RecentFiles(str(home / "recents.json")),
        credentials=CredentialStore(fallback_path=home / "credentials.json"),
        client=None,
        server_info=None,
        offline=False,
    )
    set_state(state)
    app = FastAPI()
    app.include_router(api_local.router, prefix=PREFIX)
    with TestClient(app) as client:
        yield client, state


def test_status_and_offline_toggle(desktop):
    client, state = desktop
    response = client.get(PREFIX + "/status")
    assert response.status_code == 200
    payload = response.json()
    assert payload["version"]
    assert payload["home"] == state.home
    assert payload["keychain"] == "file"
    assert payload["server"] is None
    assert payload["offline"] is False

    state.server_info = {
        "url": "https://chartlane.example",
        "user": "alice",
        "site": "default",
        "password": "not-for-response",
    }
    response = client.post(PREFIX + "/offline", json={"offline": True})
    assert response.status_code == 200
    assert response.json() == {"offline": True}
    assert state.offline is True

    payload = client.get(PREFIX + "/status").json()
    assert payload["offline"] is True
    assert payload["server"] == {
        "url": "https://chartlane.example",
        "user": "alice",
        "site": "default",
    }
    assert "not-for-response" not in response.text

    assert client.post(
        PREFIX + "/offline", json={"offline": False}
    ).json() == {"offline": False}


def test_workbook_round_trip_and_recents(desktop, tmp_path):
    client, _ = desktop
    path = tmp_path / "demo.chartlane"
    workbook = {"name": "Demo", "datasources": [], "sheets": []}

    response = client.post(
        PREFIX + "/workbook/save",
        json={"path": str(path), "workbook": workbook},
    )
    assert response.status_code == 200
    assert response.json() == {"path": str(path.resolve())}

    response = client.post(
        PREFIX + "/workbook/open", json={"path": str(path)}
    )
    assert response.status_code == 200
    assert response.json() == {
        "workbook": workbook,
        "path": str(path.resolve()),
        "kind": "chartlane",
        "extracts": {},
        "restored": 0,
    }

    recents = client.get(PREFIX + "/recents").json()
    assert len(recents) == 1
    assert recents[0]["path"] == str(path.resolve())
    assert recents[0]["name"] == path.name
    assert recents[0]["kind"] == "chartlane"

    assert client.post(
        PREFIX + "/recents/remove", json={"path": str(path)}
    ).json() == {"ok": True}
    assert client.get(PREFIX + "/recents").json() == []

    client.post(
        PREFIX + "/workbook/save",
        json={"path": str(path), "workbook": workbook},
    )
    assert client.delete(PREFIX + "/recents").json() == {"ok": True}
    assert client.get(PREFIX + "/recents").json() == []


def test_packaged_workbook_unpacks_extracts(desktop, tmp_path):
    client, _ = desktop
    source = tmp_path / "orders.parquet"
    source.write_bytes(b"parquet-test-data")
    path = tmp_path / "packaged.chartlanex"
    workbook = {"name": "Packaged"}

    response = client.post(
        PREFIX + "/workbook/save",
        json={
            "path": str(path),
            "workbook": workbook,
            "extracts": {"orders": str(source)},
        },
    )
    assert response.status_code == 200

    response = client.post(
        PREFIX + "/workbook/open", json={"path": str(path)}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["kind"] == "chartlanex"
    assert payload["workbook"] == workbook
    unpacked = Path(payload["extracts"]["orders"])
    assert unpacked.read_bytes() == source.read_bytes()


def test_invalid_workbook_is_a_client_error(desktop, tmp_path):
    client, _ = desktop
    response = client.post(
        PREFIX + "/workbook/save",
        json={"path": str(tmp_path / "bad.txt"), "workbook": {}},
    )
    assert response.status_code == 400

    missing = tmp_path / "missing.chartlane"
    response = client.post(
        PREFIX + "/workbook/open", json={"path": str(missing)}
    )
    assert response.status_code == 404


def test_credentials_never_return_the_password(desktop):
    client, state = desktop
    account = "connection:orders"
    password = "test-only-password"

    response = client.put(
        PREFIX + "/credentials/" + account,
        json={"user": "alice", "password": password},
    )
    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert state.credentials.get(account)["user"] == "alice"

    response = client.get(PREFIX + "/credentials/" + account)
    assert response.status_code == 200
    assert response.json() == {"exists": True, "user": "alice"}
    assert password not in response.text

    assert client.get(PREFIX + "/credentials/missing").json() == {
        "exists": False,
        "user": None,
    }
    assert client.delete(PREFIX + "/credentials/" + account).json() == {
        "ok": True
    }
    assert client.get(PREFIX + "/credentials/" + account).json() == {
        "exists": False,
        "user": None,
    }


def test_tableau_import_success_and_failure(desktop, tmp_path, monkeypatch):
    client, state = desktop
    from chartlane.importer import convert

    source = tmp_path / "sample.twb"
    source.write_text("<workbook />", encoding="utf-8")
    calls = {}

    def fake_import(path, out_dir, filename):
        calls.update(path=path, out_dir=out_dir, filename=filename)
        return {
            "workbook": {"name": "Imported"},
            "report": {"warnings": ["one warning"]},
        }

    monkeypatch.setattr(convert, "import_path", fake_import)
    response = client.post(
        PREFIX + "/tableau/open", json={"path": str(source)}
    )
    assert response.status_code == 200
    assert response.json() == {
        "workbook": {"name": "Imported"},
        "report": {"warnings": ["one warning"]},
    }
    assert calls["path"] == str(source)
    assert calls["filename"] == source.name
    assert calls["out_dir"] == str(
        Path(state.home) / "extracts" / "imported" / "sample"
    )

    def broken_import(path, out_dir, filename):
        raise ValueError("invalid XML")

    monkeypatch.setattr(convert, "import_path", broken_import)
    response = client.post(
        PREFIX + "/tableau/open", json={"path": str(source)}
    )
    assert response.status_code == 400
    assert "invalid XML" in response.json()["detail"]


def test_extract_refresh_result_and_errors(desktop, monkeypatch):
    client, _ = desktop

    class Store:
        def refresh(self, datasource_id):
            if datasource_id == "missing":
                raise KeyError(datasource_id)
            if datasource_id == "broken":
                raise RuntimeError("backend failure")
            return {"datasourceId": datasource_id, "refreshed": True}

    module = types.ModuleType("chartlane.api.data")
    module.store = Store()
    monkeypatch.setitem(sys.modules, "chartlane.api.data", module)

    response = client.post(
        PREFIX + "/extract/refresh", json={"datasourceId": "orders"}
    )
    assert response.status_code == 200
    assert response.json() == {"datasourceId": "orders", "refreshed": True}

    response = client.post(
        PREFIX + "/extract/refresh", json={"datasourceId": "missing"}
    )
    assert response.status_code == 404

    response = client.post(
        PREFIX + "/extract/refresh", json={"datasourceId": "broken"}
    )
    assert response.status_code == 400

    module.store = object()
    response = client.post(
        PREFIX + "/extract/refresh", json={"datasourceId": "orders"}
    )
    assert response.status_code == 501
