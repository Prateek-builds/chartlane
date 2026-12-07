# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Generate the synthetic reference workbook and its case manifest."""
import argparse
import csv
import json
import re
import zipfile
import sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from tests.parity import cases, runner, table


def _sheet_name(case_id):
    return re.sub(r"[^A-Za-z0-9]", "_", case_id)


def _write_text(path, text):
    path.write_bytes(text.encode("utf-8"))


def generate(out_dir, only=None):
    """Generate workbook inputs, returning the manifest as a list of dicts."""
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    pattern = re.compile(only) if only else None
    entries = []
    items = []

    for case in cases.CASES:
        if not case.tableau or case.kind == "error":
            continue
        if pattern is not None and not pattern.search(case.id):
            continue
        sheet = _sheet_name(case.id)
        dims = ["ID"] if case.kind == "row" else list(case.dims)
        cols = list(case.cols)
        entries.append({
            "case": case.id,
            "sheet": sheet,
            "csv": sheet + ".csv",
            "dims": dims,
            "cols": cols,
            "ftype": case.ftype,
            "confirm": bool(case.confirm),
            "formula": case.formula,
        })
        items.append({
            "case": case.id,
            "sheet": sheet,
            "formula": case.formula,
            "helpers": dict(case.helpers),
            "params": dict(case.params),
            "dims": list(dims),
            "cols": list(cols),
            "ftype": case.ftype,
            "compute": case.compute,
            "filters": list(case.filters),
        })

    facts = table.csv_text()
    _write_text(out / "ref_facts.csv", facts)
    manifest = json.dumps(entries, ensure_ascii=False, indent=2) + "\n"
    _write_text(out / "manifest.json", manifest)

    with (out / "calcs.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(["sheet", "name", "formula", "expected_type"])
        for item in items:
            writer.writerow([
                item["sheet"], runner.CALC, item["formula"], item["ftype"] or ""
            ])

    # Keep this optional while the workbook XML builder is being developed.
    from tools.reference_workbook.twb import build_twb

    twb_xml = build_twb(items, "ref_facts.csv")
    if isinstance(twb_xml, bytes):
        twb_xml = twb_xml.decode("utf-8")
    _write_text(out / "chartlane_reference.twb", twb_xml)

    packed_xml = twb_xml.replace("ref_facts.csv", "Data/ref_facts.csv")
    with zipfile.ZipFile(out / "chartlane_reference.twbx", "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("chartlane_reference.twb", packed_xml)
        archive.writestr("Data/ref_facts.csv", facts)
    return entries


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, help="output directory")
    parser.add_argument("--only", help="regular expression applied to case ids")
    args = parser.parse_args(argv)
    return generate(args.out, only=args.only)


if __name__ == "__main__":
    main()
