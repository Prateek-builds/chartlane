# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Persistent, bounded list of recently opened local workbooks."""

import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List


def _absolute(path: str) -> str:
    return os.path.abspath(os.path.expanduser(os.fspath(path)))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _entry(path: str, opened: str) -> Dict[str, str]:
    suffix = Path(path).suffix.lower()
    return {
        "path": path,
        "name": os.path.basename(path),
        "kind": suffix[1:] if suffix else "",
        "opened": opened,
    }


class RecentFiles:
    def __init__(self, path: str, limit: int = 15):
        self.path = Path(path).expanduser().resolve()
        self.limit = max(0, int(limit))

    def _load(self) -> List[Dict[str, str]]:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, ValueError):
            return []
        if not isinstance(raw, list):
            return []

        entries: List[Dict[str, str]] = []
        for item in raw:
            if not isinstance(item, dict):
                continue
            path = item.get("path")
            opened = item.get("opened")
            if not isinstance(path, str) or not isinstance(opened, str):
                continue
            entries.append(_entry(_absolute(path), opened))
        return entries

    def _save(self, entries: List[Dict[str, str]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary_name = tempfile.mkstemp(
            dir=str(self.path.parent),
            prefix="." + self.path.name + ".",
            suffix=".tmp",
        )
        os.close(fd)
        temporary = Path(temporary_name)
        try:
            with temporary.open("w", encoding="utf-8") as handle:
                json.dump(entries, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
            os.replace(str(temporary), str(self.path))
        except BaseException:
            try:
                temporary.unlink()
            except OSError:
                pass
            raise

    def add(self, file_path: str) -> None:
        absolute = _absolute(file_path)
        entries = [item for item in self._load() if item["path"] != absolute]
        entries.insert(0, _entry(absolute, _now()))
        self._save(entries[: self.limit])

    def list(self) -> List[Dict[str, str]]:
        entries = self._load()
        kept: List[Dict[str, str]] = []
        seen = set()
        changed = False
        for entry in entries:
            if len(kept) >= self.limit:
                changed = True
                break
            path = entry["path"]
            if path in seen or not os.path.exists(path):
                changed = True
                continue
            seen.add(path)
            kept.append(entry)
        if changed:
            self._save(kept)
        return [dict(entry) for entry in kept]

    def remove(self, path: str) -> None:
        absolute = _absolute(path)
        entries = self._load()
        remaining = [item for item in entries if item["path"] != absolute]
        if len(remaining) != len(entries):
            self._save(remaining)

    def clear(self) -> None:
        self._save([])
