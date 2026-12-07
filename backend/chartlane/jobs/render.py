# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Render workbook views with the headless browser helper."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Optional
import urllib.error
import urllib.parse
import urllib.request


class RenderError(Exception):
    """Raised when a view cannot be rendered."""


class RenderUnavailable(RenderError):
    """Raised when this host does not have the required rendering runtime."""


_NODE_MISSING_MESSAGE = (
    "node is not installed on this host: image/PDF exports run on the worker"
)
_CHROMIUM_MISSING_MESSAGE = "Chromium is not installed (set CHARTLANE_CHROMIUM_PATH)"


def _stderr_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace").strip()
    return str(value).strip()


def _configured_timeout(timeout: float) -> float:
    """Return the explicit timeout, overridden by CHARTLANE_RENDER_TIMEOUT."""
    configured = os.environ.get("CHARTLANE_RENDER_TIMEOUT")
    if configured is None or not configured.strip():
        return timeout
    try:
        value = float(configured)
    except ValueError as exc:
        raise RenderError("CHARTLANE_RENDER_TIMEOUT must be a number") from exc
    if value <= 0:
        raise RenderError("CHARTLANE_RENDER_TIMEOUT must be greater than zero")
    return value


def _preflight(base_url: str, script: str) -> None:
    """Check the local renderer and web app before starting a Node process."""
    if "CHARTLANE_RENDER_SKIP_PREFLIGHT" in os.environ:
        return

    if not shutil.which("node"):
        raise RenderUnavailable(_NODE_MISSING_MESSAGE)

    if not Path(script).is_file():
        raise RenderUnavailable("render script is missing: %s" % script)

    try:
        # An HTTP error still proves that the web app host is reachable. Only
        # transport, URL, and timeout failures make the preflight fail.
        with urllib.request.urlopen(base_url, timeout=5):
            pass
    except urllib.error.HTTPError:
        return
    except Exception as exc:
        raise RenderError(
            "cannot reach the web app at %s (CHARTLANE_RENDER_BASE_URL)" % base_url
        ) from exc


def _is_chromium_missing(detail: str) -> bool:
    """Recognize Playwright's missing-browser diagnostics."""
    normalized = detail.lower().replace("\u2019", "'")
    markers = (
        "executable doesn't exist",
        "executable does not exist",
        "playwright install",
        "chromium is not installed",
        "please run the following command to download new browsers",
    )
    return any(marker in normalized for marker in markers)


def render_view(
    workbook_id: int,
    view: str,
    fmt: str,
    token: str,
    base_url: Optional[str] = None,
    timeout: float = 20,
    scale: float = 1.0,
    filters: Optional[str] = None,
) -> bytes:
    """Render a workbook view and return the PNG or PDF bytes.

    The Node helper receives the raw session token and uses it as the
    ``chartlane_session`` cookie for the host of the supplied base URL.
    """
    if fmt not in ("png", "pdf"):
        raise RenderError("fmt must be 'png' or 'pdf'")

    timeout = _configured_timeout(timeout)
    base_url = (
        base_url
        or os.environ.get("CHARTLANE_RENDER_BASE_URL")
        or "http://localhost:8750"
    )
    url = "%s/server#/render/%s/%s" % (
        base_url.rstrip("/"),
        workbook_id,
        view,
    )
    if filters is not None:
        url = "%s?filters=%s" % (
            url,
            urllib.parse.quote(filters, safe=""),
        )
    script = os.environ.get("CHARTLANE_RENDER_SCRIPT") or str(
        Path(__file__).parents[3] / "frontend/src/server/render/shot.mjs"
    )

    _preflight(base_url, script)

    fd, tmpfile = tempfile.mkstemp(
        prefix="chartlane-render-", suffix=".%s" % fmt
    )
    os.close(fd)
    command = [
        "node",
        script,
        "--url",
        url,
        "--cookie",
        token,
        "--format",
        fmt,
        "--out",
        tmpfile,
        "--timeout",
        str(int(timeout * 1000)),
    ]
    chromium = os.environ.get("CHARTLANE_CHROMIUM_PATH")
    if chromium:
        command.extend(["--chromium", chromium])
    if scale != 1.0:
        command.extend(["--scale", str(scale)])

    try:
        try:
            completed = subprocess.run(
                command, capture_output=True, timeout=timeout
            )
        except subprocess.TimeoutExpired as exc:
            detail = _stderr_text(getattr(exc, "stderr", None))
            message = "render timed out after %s seconds" % timeout
            if detail:
                message = "%s: %s" % (message, detail)
            raise RenderError(message) from exc
        except FileNotFoundError as exc:
            raise RenderError("node executable not found") from exc
        except OSError as exc:
            raise RenderError("could not start node: %s" % exc) from exc

        if completed.returncode != 0:
            detail = _stderr_text(getattr(completed, "stderr", None))
            if detail:
                if _is_chromium_missing(detail):
                    raise RenderUnavailable(_CHROMIUM_MISSING_MESSAGE)
                raise RenderError(detail)
            raise RenderError(
                "render failed with exit code %s" % completed.returncode
            )

        try:
            output = Path(tmpfile).read_bytes()
        except FileNotFoundError as exc:
            raise RenderError("render produced empty output") from exc
        except OSError as exc:
            raise RenderError("could not read render output: %s" % exc) from exc

        if not output:
            raise RenderError("render produced empty output")
        return output
    finally:
        try:
            os.unlink(tmpfile)
        except OSError:
            pass
