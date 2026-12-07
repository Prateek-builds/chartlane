# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import os
import queue
import socket
import subprocess
import sys
import threading
from pathlib import Path

import httpx


BACKEND = Path(__file__).resolve().parents[2]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from chartlane.desktop.main import find_free_port


def test_find_free_port():
    port = find_free_port()
    assert isinstance(port, int)
    assert 1 <= port <= 65535

    # The returned port can immediately be used by the caller.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", port))


def _readline_with_timeout(stream, timeout):
    lines = queue.Queue()

    def read():
        try:
            lines.put(stream.readline())
        except (OSError, ValueError):
            lines.put("")

    thread = threading.Thread(target=read, daemon=True)
    thread.start()
    try:
        return lines.get(timeout=timeout)
    except queue.Empty:
        raise AssertionError("timed out waiting for the sidecar readiness line")


def test_sidecar_ready_health_status_and_terminate(tmp_path):
    env = os.environ.copy()
    env["PYTHONPATH"] = str(BACKEND) + os.pathsep + env.get("PYTHONPATH", "")
    env["PYTHONUNBUFFERED"] = "1"
    env["CHARTLANE_STRICT_ROUTES"] = "0"

    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "chartlane.desktop.main",
            "--port",
            "0",
            "--home",
            str(tmp_path),
        ],
        cwd=str(BACKEND),
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
    )

    try:
        line = _readline_with_timeout(process.stdout, timeout=45)
        assert line.startswith("CHARTLANE_READY "), line
        ready = json.loads(line[len("CHARTLANE_READY "):])
        port = ready["port"]
        assert isinstance(port, int) and 1 <= port <= 65535

        with httpx.Client(
            base_url="http://127.0.0.1:{}".format(port),
            timeout=10,
            trust_env=False,
        ) as client:
            health = client.get("/api/health")
            status = client.get("/api/desktop/status")

        assert health.status_code == 200, health.text
        assert status.status_code == 200, status.text
        payload = status.json()
        assert payload["home"] == str(tmp_path)
        assert payload["keychain"] in ("file", "keyring")
        assert payload["server"] is None
        assert payload["offline"] is False
        assert "version" in payload
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
        for stream in (process.stdin, process.stdout, process.stderr):
            if stream is not None:
                stream.close()
