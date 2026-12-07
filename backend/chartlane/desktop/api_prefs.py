# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Preferences and application-information routes for ChartLane Desktop."""

import os
import platform
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, HTTPException

from chartlane.desktop.prefs import Preferences
from chartlane.desktop.state import get_state


router = APIRouter()


def _preferences() -> Preferences:
    home = Path(get_state().home).expanduser()
    return Preferences(home / "preferences.json")


@router.get("/preferences")
def get_preferences() -> Dict[str, Any]:
    return _preferences().get()


@router.put("/preferences")
def update_preferences(patch: Dict[str, Any]) -> Dict[str, Any]:
    try:
        return _preferences().update(patch)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/about")
def about() -> Dict[str, str]:
    return {
        "name": "ChartLane Desktop",
        "version": os.environ.get("CHARTLANE_DESKTOP_VERSION") or "dev",
        "python": platform.python_version(),
        "platform": platform.platform(),
        "backend": "chartlane-desktop-sidecar",
        "home": str(get_state().home),
        "copyright": "Copyright © 2026 Prateek Bhargava and the ChartLane contributors",
    }
