# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Attach local external files to workbook content for publishing."""

import base64
import copy
import hashlib
from pathlib import Path
from typing import Dict, List, Optional, Tuple


_BYTES_PER_MB = 1_000_000


def attach_external_files(
    content: dict,
    files: Dict[str, str],
    limit_bytes: int = 20_000_000,
) -> Tuple[dict, List[str]]:
    """Return workbook content with an external-file manifest and warnings.

    Files are considered for inclusion smallest-first so a large file cannot
    consume the entire budget before smaller files are considered. The manifest
    itself retains the caller's ordering. Files omitted because of the budget
    retain their metadata but do not contain base64 data.
    """
    result = copy.deepcopy(content)
    if not files:
        return result, []

    # None denotes a missing or unreadable file; b"" remains a valid empty file.
    prepared: List[Tuple[str, Optional[bytes]]] = []
    for name, path in files.items():
        try:
            data: Optional[bytes] = Path(path).read_bytes()
        except (OSError, TypeError, ValueError):
            data = None
        prepared.append((name, data))

    included = set()
    total_size = 0
    candidates = [
        (index, len(data))
        for index, (_, data) in enumerate(prepared)
        if data is not None
    ]
    candidates.sort(key=lambda candidate: (candidate[1], candidate[0]))

    for index, size in candidates:
        if total_size + size <= limit_bytes:
            included.add(index)
            total_size += size

    entries = []
    warnings: List[str] = []
    for index, (name, data) in enumerate(prepared):
        if data is None:
            warnings.append(f"{name} is missing")
            continue

        size = len(data)
        entry = {
            "name": name,
            "size": size,
            "sha256": hashlib.sha256(data).hexdigest(),
        }
        if index in included:
            entry["base64"] = base64.b64encode(data).decode("ascii")
        else:
            size_mb = size / _BYTES_PER_MB
            warnings.append(
                f"{name} is too large to include ({size_mb:.1f} MB)"
            )
        entries.append(entry)

    result["externalFiles"] = entries
    return result, warnings
