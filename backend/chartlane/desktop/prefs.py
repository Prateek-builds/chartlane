# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Persistent user preferences for ChartLane Desktop."""

import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, Union


DEFAULTS: Dict[str, Any] = {
    "theme": "system",
    "confirmOnClose": True,
    "openStartPage": True,
    "checkUpdates": False,
    "defaultProjectName": "",
    "extractDirectory": "",
}


class Preferences:
    """A small, validated JSON preferences file."""

    def __init__(self, path: Union[str, os.PathLike]) -> None:
        self.path = Path(path).expanduser()

    def get(self) -> Dict[str, Any]:
        """Return defaults overlaid with valid values from the file."""
        values = dict(DEFAULTS)
        try:
            with self.path.open("r", encoding="utf-8") as handle:
                stored = json.load(handle)
        except (OSError, ValueError, TypeError):
            return values

        if not isinstance(stored, dict):
            return values

        for key, default in DEFAULTS.items():
            value = stored.get(key)
            if isinstance(value, type(default)):
                values[key] = value
        return values

    def update(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        """Validate and apply a partial update, returning all preferences."""
        if not isinstance(patch, dict):
            raise ValueError("preferences patch must be an object")

        for key, value in patch.items():
            if key not in DEFAULTS:
                raise ValueError("unknown preference: %s" % key)
            expected = type(DEFAULTS[key])
            if not isinstance(value, expected):
                raise ValueError(
                    "preference %s must be of type %s" % (key, expected.__name__)
                )

        values = self.get()
        values.update(patch)
        self._write_atomic(values)
        return values

    def _write_atomic(self, values: Dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(
            dir=str(self.path.parent),
            prefix=self.path.name + ".",
            suffix=".tmp",
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(values, handle, ensure_ascii=False, indent=2, sort_keys=True)
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, str(self.path))
        except Exception:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise
