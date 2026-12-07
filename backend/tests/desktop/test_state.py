# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from pathlib import Path

import pytest
from fastapi import HTTPException

from chartlane.desktop import keychain
from chartlane.desktop.keychain import CredentialStore
from chartlane.desktop.recents import RecentFiles
from chartlane.desktop.server_client import ServerClient
from chartlane.desktop.state import DesktopState, get_state, set_state


@pytest.fixture(autouse=True)
def isolated_state(monkeypatch):
    # Never probe or modify a developer's real system keyring in these tests.
    monkeypatch.setattr(keychain, "keyring", None)
    set_state(None)
    yield
    set_state(None)


def test_desktop_state_initializes_local_services(tmp_path):
    home = tmp_path / "nested" / "desktop-home"
    desktop = DesktopState(home)

    assert Path(desktop.home) == home.resolve()
    assert home.is_dir()
    assert isinstance(desktop.recents, RecentFiles)
    assert isinstance(desktop.credentials, CredentialStore)
    assert desktop.recents.path == (home / "recents.json").resolve()
    assert desktop.credentials.fallback_path == home / "credentials.json"
    assert desktop.credentials.backend_name == "file"
    assert desktop.client is None
    assert desktop.server_info is None
    assert desktop.offline is False

    workbook = tmp_path / "analysis.chartlane"
    workbook.write_text("{}", encoding="utf-8")
    desktop.recents.add(str(workbook))
    assert desktop.recents.list()[0]["path"] == str(workbook)


def test_server_enforces_signin_and_offline_state(tmp_path):
    desktop = DesktopState(tmp_path)

    with pytest.raises(HTTPException) as error:
        desktop.server()
    assert error.value.status_code == 409
    assert error.value.detail == "not signed in"

    # Offline applies to every server route, even without a session.
    desktop.offline = True
    with pytest.raises(HTTPException) as error:
        desktop.server()
    assert error.value.status_code == 503
    assert error.value.detail == "offline"

    client = ServerClient("chartlane.corp.example/")
    desktop.client = client
    try:
        desktop.offline = False
        assert desktop.server() is client

        desktop.offline = True
        with pytest.raises(HTTPException) as error:
            desktop.server()
        assert error.value.status_code == 503
        assert error.value.detail == "offline"
    finally:
        client.close()
        desktop.client = None


def test_get_state_is_lazy_cached_and_overridable(tmp_path, monkeypatch):
    first_home = tmp_path / "first"
    second_home = tmp_path / "second"
    monkeypatch.setenv("CHARTLANE_HOME", str(first_home))

    first = get_state()
    assert Path(first.home) == first_home.resolve()
    assert get_state() is first

    # Changing the environment does not replace an existing process state.
    monkeypatch.setenv("CHARTLANE_HOME", str(second_home))
    assert get_state() is first

    replacement = DesktopState(tmp_path / "replacement")
    set_state(replacement)
    assert get_state() is replacement

    # Resetting restores lazy creation and rereads CHARTLANE_HOME.
    set_state(None)
    recreated = get_state()
    assert recreated is not first
    assert recreated is not replacement
    assert Path(recreated.home) == second_home.resolve()
    assert get_state() is recreated
