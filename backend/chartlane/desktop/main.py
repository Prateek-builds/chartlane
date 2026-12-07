# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ChartLane Desktop's local HTTP sidecar."""
import argparse
import json
import os
import socket
import sys
import threading
import time
from typing import Optional, Sequence

from starlette.exceptions import HTTPException
from starlette.staticfiles import StaticFiles


HOST = "127.0.0.1"


def find_free_port() -> int:
    """Return a currently free TCP port on the loopback interface."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((HOST, 0))
        return int(sock.getsockname()[1])


class SPAStaticFiles(StaticFiles):
    """Static files with index.html fallback for client-side routes."""

    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except HTTPException as exc:
            method = scope.get("method", "GET")
            normalized = path.lstrip("/")
            if (
                exc.status_code == 404
                and method in ("GET", "HEAD")
                and normalized != "api"
                and not normalized.startswith("api/")
            ):
                return await super().get_response("index.html", scope)
            raise


def _watch_stdin(server) -> None:
    """Ask uvicorn to stop when the parent closes its side of stdin."""
    stream = sys.stdin
    if stream is None:
        return
    try:
        stream.read()
    except (OSError, ValueError):
        # Interactive/captured streams may not support reading; they are not
        # reliable lifetime signals, so leave the server running.
        return
    server.should_exit = True


def _announce_ready(server, port: int, stopped: threading.Event) -> None:
    """Announce readiness only after the listening socket accepts a connection."""
    while not stopped.is_set() and not server.should_exit:
        if getattr(server, "started", False):
            try:
                with socket.create_connection((HOST, port), timeout=0.5):
                    pass
            except OSError:
                time.sleep(0.02)
                continue
            if not stopped.is_set() and not server.should_exit:
                print("CHARTLANE_READY " + json.dumps({"port": port}), flush=True)
            return
        time.sleep(0.02)


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run the ChartLane Desktop sidecar")
    parser.add_argument("--port", type=int, default=0, help="TCP port; 0 selects a free port")
    parser.add_argument("--home", help="ChartLane home directory (default: CHARTLANE_HOME or ~/.chartlane)")
    parser.add_argument("--static", help="Built frontend directory to serve at /")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = _argument_parser()
    args = parser.parse_args(argv)
    if args.port < 0 or args.port > 65535:
        parser.error("--port must be between 0 and 65535")

    home_value = args.home or os.environ.get("CHARTLANE_HOME") or "~/.chartlane"
    home = os.path.abspath(os.path.expanduser(home_value))
    os.makedirs(home, exist_ok=True)

    # These must be set before importing the application or any of its stores.
    os.environ["CHARTLANE_DEV"] = "1"
    os.environ["CHARTLANE_HOME"] = home

    static_dir = None
    if args.static:
        static_dir = os.path.abspath(os.path.expanduser(args.static))
        if not os.path.isdir(static_dir):
            parser.error("--static must name an existing directory")

    import uvicorn
    from chartlane.app import app

    # The application has already mounted every API router; / must be last.
    if static_dir:
        app.mount(
            "/",
            SPAStaticFiles(directory=static_dir, html=True),
            name="desktop-frontend",
        )

    port = args.port if args.port else find_free_port()
    config = uvicorn.Config(
        app,
        host=HOST,
        port=port,
        access_log=False,
        log_level="warning",
    )
    server = uvicorn.Server(config)
    stopped = threading.Event()

    threading.Thread(
        target=_watch_stdin,
        args=(server,),
        name="chartlane-stdin-watch",
        daemon=True,
    ).start()
    threading.Thread(
        target=_announce_ready,
        args=(server, port, stopped),
        name="chartlane-ready-watch",
        daemon=True,
    ).start()

    try:
        # Running in the main thread lets uvicorn install SIGINT/SIGTERM handlers.
        server.run()
    finally:
        stopped.set()
        server.should_exit = True
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
