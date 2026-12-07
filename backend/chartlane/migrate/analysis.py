# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Download and import every Tableau workbook and data source."""
import concurrent.futures
import json
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from chartlane.importer.convert import import_bytes

from .tableau_rest import TableauClient

_COLOURS = ("green", "amber", "red")


def _filename(item: Dict[str, Any], kind: str, data: bytes) -> str:
    packaged = data.startswith(b"PK")
    if kind == "workbook":
        extension = ".twbx" if packaged else ".twb"
    else:
        extension = ".tdsx" if packaged else ".tds"
    base = item.get("contentUrl") or item.get("name") or str(item.get("id"))
    return base + extension


def _failure(item: Dict[str, Any], exc: Exception) -> Dict[str, Any]:
    return {
        "id": item.get("id"),
        "name": item.get("name") or "",
        "status": "red",
        "counts": {"green": 0, "amber": 0, "red": 0},
        "codes": [],
        "chartlanePath": None,
        "reportPath": None,
        "error": str(exc) or exc.__class__.__name__,
    }


def _analyse_item(
    client: TableauClient,
    item: Dict[str, Any],
    kind: str,
    out_dir: Path,
    include_extracts: bool,
) -> Dict[str, Any]:
    item_id = item.get("id")
    plural = "workbooks" if kind == "workbook" else "datasources"
    target = out_dir / plural / str(item_id)
    try:
        if kind == "workbook":
            data = client.download_workbook(
                item_id, include_extract=include_extracts
            )
        else:
            data = client.download_datasource(
                item_id, include_extract=include_extracts
            )

        target.mkdir(parents=True, exist_ok=True)
        imported = import_bytes(
            data,
            _filename(item, kind, data),
            out_dir=str(target),
        )
        workbook = imported["workbook"]
        report = imported["report"]

        status = report.get("status")
        if status not in _COLOURS:
            raise ValueError("import returned invalid report status %r" % (status,))
        raw_counts = report.get("counts") or {}
        counts = {
            colour: int(raw_counts.get(colour, 0) or 0)
            for colour in _COLOURS
        }
        codes = sorted(
            {
                entry.get("code")
                for entry in report.get("entries") or []
                if entry.get("status") in ("amber", "red")
                and entry.get("code")
            }
        )

        chartlane_path = target / "workbook.chartlane.json"
        report_path = target / "report.json"
        with chartlane_path.open("w", encoding="utf-8") as stream:
            json.dump(workbook, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        with report_path.open("w", encoding="utf-8") as stream:
            json.dump(report, stream, ensure_ascii=False, indent=2)
            stream.write("\n")

        return {
            "id": item_id,
            "name": item.get("name") or "",
            "status": status,
            "counts": counts,
            "codes": codes,
            "chartlanePath": str(chartlane_path),
            "reportPath": str(report_path),
            "error": None,
        }
    except Exception as exc:
        return _failure(item, exc)


def analyze(
    client: TableauClient,
    inventory: Dict[str, Any],
    out_dir: str,
    include_extracts: bool = False,
    progress: Optional[Callable[[str, str, str], None]] = None,
    workers: int = 1,
) -> Dict[str, Any]:
    """Import the source site, recording failures without stopping later items."""
    if workers < 1:
        raise ValueError("workers must be at least 1")

    root = Path(out_dir)
    result: Dict[str, Any] = {"workbooks": {}, "datasources": {}}
    kinds = (
        ("workbooks", "workbook"),
        ("datasources", "datasource"),
    )

    if workers == 1:
        for plural, singular in kinds:
            entries: Dict[str, Dict[str, Any]] = {}
            for item in inventory.get(plural) or []:
                entry = _analyse_item(
                    client, item, singular, root, include_extracts
                )
                entries[entry["id"]] = entry
                if progress is not None:
                    progress(singular, entry["id"], entry["status"])
            result[plural] = entries
        return result

    jobs: List[Tuple[str, str, Dict[str, Any]]] = [
        (plural, singular, item)
        for plural, singular in kinds
        for item in inventory.get(plural) or []
    ]
    completed: Dict[int, Dict[str, Any]] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {
            pool.submit(
                _analyse_item,
                client,
                item,
                singular,
                root,
                include_extracts,
            ): (index, singular, item)
            for index, (_, singular, item) in enumerate(jobs)
        }
        for future in concurrent.futures.as_completed(futures):
            index, singular, item = futures[future]
            try:
                entry = future.result()
            except Exception as exc:
                entry = _failure(item, exc)
            completed[index] = entry
            if progress is not None:
                progress(singular, entry["id"], entry["status"])

    for index, (plural, _, _) in enumerate(jobs):
        entry = completed[index]
        result[plural][entry["id"]] = entry
    return result
