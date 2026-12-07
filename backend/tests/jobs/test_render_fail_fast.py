# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Fail-fast checks for the headless renderer and export error statuses."""

import subprocess
import time
import urllib.error

import pytest

from chartlane.jobs import exports, render


def _enable_preflight(monkeypatch):
    monkeypatch.delenv("CHARTLANE_RENDER_SKIP_PREFLIGHT", raising=False)


def _make_script(tmp_path, monkeypatch):
    script = tmp_path / "shot.mjs"
    script.write_text("// test render script\n", encoding="utf-8")
    monkeypatch.setenv("CHARTLANE_RENDER_SCRIPT", str(script))
    return script


def test_missing_node_is_render_unavailable(tmp_path, monkeypatch):
    _enable_preflight(monkeypatch)
    _make_script(tmp_path, monkeypatch)
    monkeypatch.setattr(render.shutil, "which", lambda name: None)

    def unexpected_run(*args, **kwargs):
        raise AssertionError("subprocess.run must not be called")

    monkeypatch.setattr(render.subprocess, "run", unexpected_run)

    with pytest.raises(render.RenderUnavailable) as caught:
        render.render_view(
            1, "Sheet1", "png", "token", base_url="http://127.0.0.1:9"
        )

    message = str(caught.value)
    assert "node" in message
    assert "worker" in message


def test_missing_script_names_its_path(tmp_path, monkeypatch):
    _enable_preflight(monkeypatch)
    missing = tmp_path / "missing-shot.mjs"
    monkeypatch.setenv("CHARTLANE_RENDER_SCRIPT", str(missing))
    monkeypatch.setattr(render.shutil, "which", lambda name: "/usr/bin/node")

    with pytest.raises(render.RenderUnavailable) as caught:
        render.render_view(
            1, "Sheet1", "png", "token", base_url="http://127.0.0.1:9"
        )

    assert str(missing) in str(caught.value)


def test_unreachable_base_url_is_render_error_within_five_seconds(
    tmp_path, monkeypatch
):
    _enable_preflight(monkeypatch)
    _make_script(tmp_path, monkeypatch)
    monkeypatch.setattr(render.shutil, "which", lambda name: "/usr/bin/node")
    base_url = "http://127.0.0.1:9"
    calls = []

    def refused(url, timeout):
        calls.append((url, timeout))
        raise urllib.error.URLError("connection refused")

    monkeypatch.setattr(render.urllib.request, "urlopen", refused)

    started = time.monotonic()
    with pytest.raises(render.RenderError) as caught:
        render.render_view(1, "Sheet1", "png", "token", base_url=base_url)
    elapsed = time.monotonic() - started

    assert elapsed < 5
    assert calls == [(base_url, 5)]
    assert base_url in str(caught.value)
    assert "CHARTLANE_RENDER_BASE_URL" in str(caught.value)
    assert not isinstance(caught.value, render.RenderUnavailable)


def test_chromium_path_is_passed_to_the_render_script(tmp_path, monkeypatch):
    script = _make_script(tmp_path, monkeypatch)
    monkeypatch.setenv("CHARTLANE_RENDER_SKIP_PREFLIGHT", "1")
    monkeypatch.setenv("CHARTLANE_CHROMIUM_PATH", "/opt/chartlane/chromium")
    monkeypatch.delenv("CHARTLANE_RENDER_TIMEOUT", raising=False)
    calls = []

    def fake_run(command, **kwargs):
        calls.append((list(command), kwargs))
        output = command[command.index("--out") + 1]
        with open(output, "wb") as stream:
            stream.write(b"png")
        return subprocess.CompletedProcess(
            command, returncode=0, stdout=b"", stderr=b""
        )

    monkeypatch.setattr(render.subprocess, "run", fake_run)

    assert render.render_view(
        7, "Overview", "png", "token", base_url="http://render.test"
    ) == b"png"

    assert len(calls) == 1
    command = calls[0][0]
    assert command[0:2] == ["node", str(script)]
    chromium_index = command.index("--chromium")
    assert command[chromium_index + 1] == "/opt/chartlane/chromium"


def test_export_route_maps_render_unavailable_to_503(monkeypatch):
    from chartlane.api import server_exports

    def fail(*args, **kwargs):
        raise render.RenderUnavailable("node is not installed on this host")

    monkeypatch.setattr(server_exports.exports, "export_view", fail)

    with pytest.raises(exports.RenderUnavailable) as caught:
        server_exports.export_workbook_view(
            1, "Sheet1", fmt="png", db=None, cur=None
        )

    assert caught.value.status == 503
    detail = str(caught.value)
    assert "Exports run on the worker" in detail
    assert "node is not installed on this host" in detail


def test_export_route_maps_other_render_errors_to_502(monkeypatch):
    from chartlane.api import server_exports

    def fail(*args, **kwargs):
        raise render.RenderError("cannot reach the web app")

    monkeypatch.setattr(server_exports.exports, "export_view", fail)

    with pytest.raises(exports.BadGateway) as caught:
        server_exports.export_workbook_view(
            1, "Sheet1", fmt="png", db=None, cur=None
        )

    assert caught.value.status == 502
    assert "cannot reach the web app" in str(caught.value)
