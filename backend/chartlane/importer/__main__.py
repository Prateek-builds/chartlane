# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Command-line interface for converting Tableau files to ChartLane workbooks."""

import argparse
import json
import sys
from pathlib import Path
from typing import Optional, Sequence

from . import convert, report
from .package import PackageError


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m chartlane.importer",
        description="Convert a Tableau workbook or datasource to ChartLane JSON.",
    )
    parser.add_argument("file", help="input .twb, .twbx, .tds, or .tdsx file")
    parser.add_argument(
        "--out",
        default=".",
        help="directory for the workbook, reports, and assets (default: current directory)",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = _parser().parse_args(argv)
    source = Path(args.file)
    out = Path(args.out)
    stem = source.stem
    assets = out / (stem + "_assets")

    try:
        out.mkdir(parents=True, exist_ok=True)
        assets.mkdir(parents=True, exist_ok=True)
        result = convert.import_path(str(source), out_dir=str(assets), filename=source.name)

        workbook = result["workbook"]
        rep = result["report"]
        (out / (stem + ".chartlane.json")).write_text(
            json.dumps(workbook, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        (out / (stem + ".report.json")).write_text(
            json.dumps(rep, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        (out / (stem + ".report.md")).write_text(
            report.render_markdown(rep), encoding="utf-8"
        )
        (out / (stem + ".report.html")).write_text(
            report.render_html(rep), encoding="utf-8"
        )
    except (OSError, PackageError) as exc:
        print("{0}: {1}".format(source, exc), file=sys.stderr)
        return 2

    counts = rep.get("counts") or {}
    print(
        "{0}: {1} (G {2}, A {3}, R {4})".format(
            source,
            rep.get("status", "green"),
            counts.get("green", 0),
            counts.get("amber", 0),
            counts.get("red", 0),
        )
    )

    entries = rep.get("entries") or []
    for status in ("red", "amber"):
        for entry in entries:
            if entry.get("status") == status:
                print(
                    "{0} {1} {2}: {3} - {4}".format(
                        status,
                        entry.get("kind", ""),
                        entry.get("name", ""),
                        entry.get("code") or "",
                        entry.get("message") or "",
                    )
                )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
