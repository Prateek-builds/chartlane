# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Remove machine-local extract paths from imported workbook documents."""
import ntpath
import posixpath
import re
from typing import Any, Dict

_WINDOWS_ABSOLUTE = re.compile(r"^[A-Za-z]:\\")


def strip_local_paths(workbook: Dict[str, Any]) -> Dict[str, Any]:
    """Strip local extract paths in place, preserving package-relative paths."""
    datasources = workbook.get("datasources", [])
    if not isinstance(datasources, list):
        return workbook

    for datasource in datasources:
        if not isinstance(datasource, dict):
            continue
        extract = datasource.get("extract")
        if not isinstance(extract, dict):
            continue

        if isinstance(extract.get("parquet"), str):
            extract["parquet"] = None

        hyper = extract.get("hyper")
        if isinstance(hyper, str):
            if hyper.startswith("/"):
                extract["hyper"] = posixpath.basename(hyper)
            elif _WINDOWS_ABSOLUTE.match(hyper):
                extract["hyper"] = ntpath.basename(hyper)

    return workbook
