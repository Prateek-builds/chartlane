# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Parquet extract paths and persistent refresh-run history."""

import json
import os
import re
import time
import uuid
from dataclasses import asdict, dataclass
from typing import Any, Dict, List, Optional

from chartlane.data.filelock import lock_for


@dataclass
class RunRecord:
    ds_id: str
    mode: str
    status: str
    rows: int
    rows_added: int
    started: str
    finished: str
    seconds: float
    error: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        data = asdict(self)
        for name in ("started", "finished"):
            value = data[name]
            if hasattr(value, "isoformat"):
                data[name] = value.isoformat()
        return data

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "RunRecord":
        values = dict(data)
        values.setdefault("error", None)
        return cls(**values)


class ExtractStore:
    """Store each data source's extract and run log in an isolated directory."""

    def __init__(self, root: str):
        self.root = os.path.abspath(os.fspath(root))
        os.makedirs(self.root, exist_ok=True)

    @staticmethod
    def _safe(ds_id: str) -> str:
        safe = re.sub(r"[^A-Za-z0-9_.-]", "_", str(ds_id))
        return "_" if safe in ("", ".", "..") else safe

    def _directory(self, ds_id: str) -> str:
        return os.path.join(self.root, self._safe(ds_id))

    def path(self, ds_id: str) -> str:
        return os.path.join(self._directory(ds_id), "extract.parquet")

    def _runs_path(self, ds_id: str) -> str:
        return os.path.join(self._directory(ds_id), "runs.jsonl")

    def lock(self, ds_id: str):
        directory = self._directory(ds_id)
        os.makedirs(directory, exist_ok=True)
        return lock_for(os.path.join(directory, ".refresh.lock"))

    def tmp_path(self, ds_id: str) -> str:
        directory = self._directory(ds_id)
        os.makedirs(directory, exist_ok=True)
        name = "extract.parquet.%s.tmp" % uuid.uuid4().hex
        return os.path.join(directory, name)

    def exists(self, ds_id: str) -> bool:
        return os.path.isfile(self.path(ds_id))

    def add_run(self, record: RunRecord) -> None:
        path = self._runs_path(record.ds_id)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        line = json.dumps(
            record.to_dict(), ensure_ascii=False, separators=(",", ":")
        )
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(line + "\n")

    def runs(self, ds_id: str) -> List[RunRecord]:
        path = self._runs_path(ds_id)
        if not os.path.isfile(path):
            return []
        records: List[RunRecord] = []
        with open(path, "r", encoding="utf-8") as handle:
            for line in handle:
                if line.strip():
                    records.append(RunRecord.from_dict(json.loads(line)))
        return records

    def swap(self, ds_id: str, tmp_path: str) -> None:
        target = self.path(ds_id)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        for attempt in range(3):
            try:
                os.replace(os.fspath(tmp_path), target)
                return
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(0.05)
