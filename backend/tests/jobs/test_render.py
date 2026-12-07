# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
from pathlib import Path
import subprocess

import pytest

from chartlane.jobs import render


@pytest.fixture
def render_script(tmp_path, monkeypatch):
    script = tmp_path / "shot.mjs"
    script.write_text("// test stub; subprocess.run is replaced\n", encoding="utf-8")
    monkeypatch.setenv("CHARTLANE_RENDER_SCRIPT", str(script))
    monkeypatch.delenv("CHARTLANE_RENDER_BASE_URL", raising=False)
    return script


def _output_path(command):
    return Path(command[command.index("--out") + 1])


def test_render_view_builds_command_and_returns_output(
    render_script, monkeypatch
):
    monkeypatch.setenv("CHARTLANE_RENDER_BASE_URL", "https://bi.example.test/")
    calls = []

    def fake_run(command, **kwargs):
        calls.append((list(command), kwargs))
        _output_path(command).write_bytes(b"png image bytes")
        return subprocess.CompletedProcess(
            command, returncode=0, stdout=b"", stderr=b""
        )

    monkeypatch.setattr(render.subprocess, "run", fake_run)

    result = render.render_view(
        17, "Overview", "png", "session-token", timeout=2.5
    )

    assert result == b"png image bytes"
    assert len(calls) == 1
    command, kwargs = calls[0]
    output = _output_path(command)
    assert command == [
        "node",
        str(render_script),
        "--url",
        "https://bi.example.test/server#/render/17/Overview",
        "--cookie",
        "session-token",
        "--format",
        "png",
        "--out",
        str(output),
        "--timeout",
        "2500",
    ]
    assert kwargs == {"capture_output": True, "timeout": 2.5}
    assert not output.exists()


def test_render_view_uses_stderr_for_nonzero_exit(render_script, monkeypatch):
    calls = []

    def fake_run(command, **kwargs):
        calls.append(list(command))
        return subprocess.CompletedProcess(
            command,
            returncode=2,
            stdout=b"",
            stderr=b"chromium could not start\n",
        )

    monkeypatch.setattr(render.subprocess, "run", fake_run)

    with pytest.raises(render.RenderError) as caught:
        render.render_view(3, "Sheet1", "pdf", "token")

    assert str(caught.value) == "chromium could not start"
    assert not _output_path(calls[0]).exists()


def test_render_view_turns_timeout_into_render_error(render_script, monkeypatch):
    calls = []

    def fake_run(command, **kwargs):
        calls.append(list(command))
        raise subprocess.TimeoutExpired(
            command, kwargs["timeout"], stderr=b"browser stalled"
        )

    monkeypatch.setattr(render.subprocess, "run", fake_run)

    with pytest.raises(render.RenderError) as caught:
        render.render_view(3, "Sheet1", "png", "token", timeout=4)

    message = str(caught.value)
    assert "render timed out" in message
    assert "4 seconds" in message
    assert "browser stalled" in message
    assert not _output_path(calls[0]).exists()


def test_render_view_reports_missing_node(render_script, monkeypatch):
    calls = []

    def fake_run(command, **kwargs):
        calls.append(list(command))
        raise FileNotFoundError(2, "No such file or directory", "node")

    monkeypatch.setattr(render.subprocess, "run", fake_run)

    with pytest.raises(render.RenderError) as caught:
        render.render_view(3, "Sheet1", "png", "token")

    assert str(caught.value) == "node executable not found"
    assert not _output_path(calls[0]).exists()


def test_render_view_rejects_empty_output(render_script, monkeypatch):
    calls = []

    def fake_run(command, **kwargs):
        calls.append(list(command))
        _output_path(command).write_bytes(b"")
        return subprocess.CompletedProcess(
            command, returncode=0, stdout=b"", stderr=b""
        )

    monkeypatch.setattr(render.subprocess, "run", fake_run)

    with pytest.raises(render.RenderError) as caught:
        render.render_view(3, "Sheet1", "png", "token")

    assert str(caught.value) == "render produced empty output"
    assert not _output_path(calls[0]).exists()
