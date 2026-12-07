# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import platform

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartlane.desktop.api_prefs import router
from chartlane.desktop.prefs import DEFAULTS, Preferences
from chartlane.desktop.state import set_state


@pytest.fixture(autouse=True)
def isolated_home(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    set_state(None)
    yield tmp_path
    set_state(None)


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(router, prefix="/api/desktop")
    with TestClient(app) as test_client:
        yield test_client


def test_missing_file_returns_independent_defaults(tmp_path):
    preferences = Preferences(tmp_path / "preferences.json")

    first = preferences.get()
    assert first == DEFAULTS
    assert not preferences.path.exists()

    first["theme"] = "dark"
    assert preferences.get()["theme"] == "system"


def test_get_merges_only_valid_known_values(tmp_path):
    path = tmp_path / "preferences.json"
    path.write_text(
        json.dumps(
            {
                "theme": "dark",
                "confirmOnClose": "yes",
                "openStartPage": False,
                "checkUpdates": 1,
                "defaultProjectName": 42,
                "extractDirectory": None,
                "unknown": "discarded",
            }
        ),
        encoding="utf-8",
    )

    expected = dict(DEFAULTS)
    expected.update({"theme": "dark", "openStartPage": False})
    assert Preferences(path).get() == expected


@pytest.mark.parametrize("contents", ['{"theme":', '["dark"]', "null"])
def test_malformed_or_non_object_file_uses_defaults(tmp_path, contents):
    path = tmp_path / "preferences.json"
    path.write_text(contents, encoding="utf-8")
    assert Preferences(path).get() == DEFAULTS


def test_update_persists_complete_normalized_preferences(tmp_path):
    path = tmp_path / "nested" / "preferences.json"
    preferences = Preferences(path)

    result = preferences.update({"theme": "dark", "confirmOnClose": False})

    assert result["theme"] == "dark"
    assert result["confirmOnClose"] is False
    assert result["openStartPage"] is True
    assert Preferences(path).get() == result
    assert json.loads(path.read_text(encoding="utf-8")) == result
    assert list(path.parent.glob("*.tmp")) == []


def test_unknown_key_is_rejected_without_changing_file(tmp_path):
    path = tmp_path / "preferences.json"
    preferences = Preferences(path)
    preferences.update({"theme": "dark"})
    before = path.read_bytes()

    with pytest.raises(ValueError, match="unknown preference"):
        preferences.update({"theme": "light", "notAPreference": True})

    assert path.read_bytes() == before


@pytest.mark.parametrize(
    "patch",
    [
        {"theme": True},
        {"confirmOnClose": "true"},
        {"openStartPage": 0},
        {"checkUpdates": None},
        {"defaultProjectName": False},
        {"extractDirectory": 12},
    ],
)
def test_update_rejects_wrong_types(tmp_path, patch):
    preferences = Preferences(tmp_path / "preferences.json")
    with pytest.raises(ValueError, match="must be of type"):
        preferences.update(patch)
    assert not preferences.path.exists()


def test_update_rejects_non_mapping_patch(tmp_path):
    preferences = Preferences(tmp_path / "preferences.json")
    with pytest.raises(ValueError, match="must be an object"):
        preferences.update(["theme", "dark"])


def test_preferences_routes_read_update_and_validate(client, tmp_path):
    response = client.get("/api/desktop/preferences")
    assert response.status_code == 200
    assert response.json() == DEFAULTS

    response = client.put(
        "/api/desktop/preferences",
        json={"theme": "dark", "checkUpdates": True},
    )
    assert response.status_code == 200
    assert response.json()["theme"] == "dark"
    assert response.json()["checkUpdates"] is True
    assert (tmp_path / "preferences.json").is_file()

    assert client.get("/api/desktop/preferences").json() == response.json()

    unknown = client.put(
        "/api/desktop/preferences", json={"unknownPreference": "value"}
    )
    assert unknown.status_code == 400

    wrong_type = client.put(
        "/api/desktop/preferences", json={"confirmOnClose": "yes"}
    )
    assert wrong_type.status_code == 400
    assert client.get("/api/desktop/preferences").json() == response.json()


def test_about_uses_environment_version_and_state_home(
    client, tmp_path, monkeypatch
):
    monkeypatch.delenv("CHARTLANE_DESKTOP_VERSION", raising=False)
    response = client.get("/api/desktop/about")
    assert response.status_code == 200
    payload = response.json()

    assert set(payload) == {
        "name",
        "version",
        "python",
        "platform",
        "backend",
        "home",
        "copyright",
    }
    assert payload["name"] == "ChartLane Desktop"
    assert payload["version"] == "dev"
    assert payload["python"] == platform.python_version()
    assert payload["platform"] == platform.platform()
    assert payload["backend"] == "chartlane-desktop-sidecar"
    assert payload["home"] == str(tmp_path.resolve())
    assert "ChartLane" in payload["copyright"]

    monkeypatch.setenv("CHARTLANE_DESKTOP_VERSION", "2.4.0")
    assert client.get("/api/desktop/about").json()["version"] == "2.4.0"
