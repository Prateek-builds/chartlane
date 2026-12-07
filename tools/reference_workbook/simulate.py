# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Simulate Tableau view-data CSV exports for parity manifest entries."""
import argparse
import csv
import datetime as dt
import decimal
import json
import math
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from tests.parity import cases, runner, table  # noqa: E402,F401


def _number(value):
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, decimal.Decimal) and not value.is_finite():
        return str(value)
    text = format(value, ".9g")
    if abs(value) >= 1000:
        # Decimal expands any exponent produced by ``g`` before grouping digits.
        text = format(decimal.Decimal(text), ",f")
    return text


def _cell(value):
    if value is None:
        return "Null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, dt.datetime):
        hour = value.hour % 12 or 12
        suffix = "AM" if value.hour < 12 else "PM"
        return "%d/%d/%04d %d:%02d:%02d %s" % (
            value.month, value.day, value.year, hour, value.minute, value.second, suffix
        )
    if isinstance(value, dt.date):
        return "%d/%d/%04d" % (value.month, value.day, value.year)
    if isinstance(value, (int, float, decimal.Decimal)):
        return _number(value)
    if isinstance(value, str):
        return value
    return str(value)


def _perturbed(value):
    if isinstance(value, bool):
        return not value
    if isinstance(value, (int, float, decimal.Decimal)):
        return value + 1
    if isinstance(value, str):
        return value + "x"
    return value


def _entries(document):
    if isinstance(document, list):
        return document
    if isinstance(document, dict):
        for key in ("entries", "sheets", "cases"):
            if isinstance(document.get(key), list):
                return document[key]
        if "csv" in document or "file" in document:
            return [document]
    return []


def _write_csv(path, header, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(header)
        for row in rows:
            writer.writerow([_cell(value) for value in row])


def simulate(manifest_path, out_dir, perturb=()):
    """Run manifest cases and return the paths successfully written."""
    with open(manifest_path, "r", encoding="utf-8-sig") as stream:
        document = json.load(stream)
    by_id = {case.id: case for case in cases.CASES}
    perturb = {perturb} if isinstance(perturb, str) else set(perturb)
    out_dir = pathlib.Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []

    for entry in _entries(document):
        case_id = entry.get("id") or entry.get("case") or entry.get("case_id")
        csv_name = entry.get("csv") or entry.get("file") or "%s.csv" % case_id
        try:
            case = by_id[case_id]
            rows, _ = runner.run_case(case)
        except Exception:
            # A formula that does not run has no simulated Tableau export.
            continue

        rows = list(rows)
        if rows and case.id in perturb:
            first = tuple(rows[0])
            rows[0] = first[:-1] + (_perturbed(first[-1]),)

        if case.kind == "row":
            dims = ["ID"]
        else:
            dims = list(case.dims) + list(case.cols)
        path = out_dir / str(csv_name)
        _write_csv(path, dims + [case.id], rows)
        written.append(path)
    return written


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--perturb", nargs="*", default=[])
    args = parser.parse_args(argv)
    simulate(args.manifest, args.out, args.perturb)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
