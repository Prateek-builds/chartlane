# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Process-local state for the ChartLane Desktop sidecar."""

import os
import threading
from pathlib import Path
from typing import Optional, Union

from fastapi import HTTPException

from .keychain import CredentialStore
from .recents import RecentFiles
from .server_client import ServerClient


class DesktopState:
    """Local services and the optional in-memory server session."""

    def __init__(self, home: Union[str, os.PathLike]):
        self.home = str(Path(home).expanduser().resolve())
        Path(self.home).mkdir(parents=True, exist_ok=True)
        self.recents = RecentFiles(os.path.join(self.home, "recents.json"))
        self.credentials = CredentialStore(
            fallback_path=os.path.join(self.home, "credentials.json")
        )
        self.client: Optional[ServerClient] = None
        self.server_info: Optional[dict] = None
        self.offline = False

    def server(self) -> ServerClient:
        """Return the signed-in client, or the error required by server routes."""
        if self.offline:
            raise HTTPException(status_code=503, detail="offline")
        if self.client is None:
            raise HTTPException(status_code=409, detail="not signed in")
        return self.client


_state: Optional[DesktopState] = None
_state_lock = threading.Lock()


def get_state() -> DesktopState:
    """Create the process state on first use, rooted at CHARTLANE_HOME."""
    global _state
    with _state_lock:
        if _state is None:
            home = os.environ.get("CHARTLANE_HOME") or str(Path.home() / ".chartlane")
            _state = DesktopState(home)
        return _state


def set_state(state: Optional[DesktopState]) -> None:
    """Replace the process state, or pass None to reset lazy initialization."""
    global _state
    with _state_lock:
        _state = state
