# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Compare Tableau reference-workbook CSV exports with ChartLane's parity results."""
import argparse
import datetime as dt
import json
import math
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from tests.parity import cases, runner, table  # noqa: E402,F401
from . import values  # noqa: E402


_CSV_RESULT_TYPES = {"integer", "real", "string", "boolean", "date", "datetime"}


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


def _same(case_id, chartlane, tableau, rel_tol, result_type=None):
    if result_type == "string" and (
            (chartlane is None and tableau == "") or
            (tableau is None and chartlane == "")):
        return True
    if chartlane is None or tableau is None:
        return (chartlane is None and tableau is None) or (
            chartlane is None and tableau == "*" and "attr" in case_id)

    if result_type == "date":
        chartlane_is_datetime = isinstance(chartlane, dt.datetime)
        tableau_is_datetime = isinstance(tableau, dt.datetime)
        if (chartlane_is_datetime != tableau_is_datetime and
                isinstance(chartlane, dt.date) and isinstance(tableau, dt.date)):
            if chartlane_is_datetime:
                if chartlane.time() != dt.time():
                    return False
                chartlane = chartlane.date()
            else:
                if tableau.time() != dt.time():
                    return False
                tableau = tableau.date()
            return chartlane == tableau

    if isinstance(chartlane, bool) or isinstance(tableau, bool):
        return type(chartlane) is type(tableau) and chartlane == tableau
    if isinstance(chartlane, (int, float)) and isinstance(tableau, (int, float)):
        return math.isclose(chartlane, tableau, rel_tol=rel_tol, abs_tol=1e-9)
    return type(chartlane) is type(tableau) and chartlane == tableau


def _failure(case, key, chartlane, tableau):
    return {"case": case.id, "formula": case.formula, "key": key,
            "chartlane": chartlane, "tableau": tableau, "confirm": case.confirm}


def compare_all(tableau_dir, manifest_path, rel_tol=1e-6, only=None):
    with open(manifest_path, "r", encoding="utf-8-sig") as stream:
        document = json.load(stream)
    by_id = {case.id: case for case in cases.CASES}
    pattern = re.compile(only) if only else None
    out_dir = pathlib.Path(tableau_dir)
    result = {"total": 0, "compared": 0, "passed": 0, "failed": [],
              "missing_csv": [], "missing_rows": [], "confirm_failed": []}

    for entry in _entries(document):
        case_id = entry.get("id") or entry.get("case") or entry.get("case_id")
        if pattern and not pattern.search(case_id):
            continue
        result["total"] += 1
        case = by_id[case_id]
        csv_name = entry.get("csv") or entry.get("file") or "%s.csv" % case_id
        path = out_dir / str(csv_name)
        if not path.exists():
            result["missing_csv"].append(case_id)
            continue
        result["compared"] += 1
        dims = ["ID"] if case.kind == "row" else list(case.dims) + list(case.cols)
        chartlane_rows, result_type = runner.run_case(case)
        ftype = case.ftype
        if ftype is None:
            ftype = result_type if result_type in _CSV_RESULT_TYPES else None
        tableau_rows = values.read_view_csv(path, dims, ftype)
        chartlane_by_key = {row[:-1]: row[-1] for row in chartlane_rows}
        tableau_by_key = {row[:-1]: row[-1] for row in tableau_rows}
        keys = list(chartlane_by_key)
        keys.extend(key for key in tableau_by_key if key not in chartlane_by_key)
        bad = False

        for key in keys:
            if key not in chartlane_by_key or key not in tableau_by_key:
                result["missing_rows"].append(_failure(
                    case, key, chartlane_by_key.get(key), tableau_by_key.get(key)))
                bad = True
                continue
            chartlane_value = chartlane_by_key[key]
            tableau_value = tableau_by_key[key]
            if not _same(case.id, chartlane_value, tableau_value, rel_tol, result_type):
                failure = _failure(case, key, chartlane_value, tableau_value)
                target = result["confirm_failed"] if case.confirm else result["failed"]
                target.append(failure)
                bad = True
        if not bad:
            result["passed"] += 1
    return result


def _cell(value):
    text = "NULL" if value is None else str(value)
    return text.replace("|", "\\|").replace("\n", " ")


def render_markdown(result):
    lines = ["# Reference workbook comparison", "",
             "Total: %d; compared: %d; passed: %d." % (
                 result["total"], result["compared"], result["passed"]), ""]
    sections = (("Confirm failures", result["confirm_failed"]),
                ("Failures", result["failed"]),
                ("Missing rows", result["missing_rows"]))
    for title, failures in sections:
        if not failures:
            continue
        lines.extend(["## " + title, "",
                      "| Case | Key | ChartLane | Tableau | Formula |",
                      "| --- | --- | --- | --- | --- |"])
        for failure in failures:
            lines.append("| %s | %s | %s | %s | %s |" % tuple(
                _cell(failure[name]) for name in
                ("case", "key", "chartlane", "tableau", "formula")))
        lines.append("")
    if result["missing_csv"]:
        lines.extend(["## Missing CSV files", ""])
        lines.extend("- `%s`" % case_id for case_id in result["missing_csv"])
        lines.append("")
    if not any(result[name] for name in
               ("failed", "missing_csv", "missing_rows", "confirm_failed")):
        lines.append("All compared cases passed.")
    return "\n".join(lines).rstrip() + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tableau", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--report", required=True)
    parser.add_argument("--json", dest="json_path")
    parser.add_argument("--rel-tol", type=float, default=1e-6)
    parser.add_argument("--only")
    args = parser.parse_args(argv)
    result = compare_all(args.tableau, args.manifest, args.rel_tol, args.only)
    report = pathlib.Path(args.report)
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(render_markdown(result), encoding="utf-8")
    if args.json_path:
        target = pathlib.Path(args.json_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("w", encoding="utf-8") as stream:
            json.dump(result, stream, indent=2, ensure_ascii=False, default=str)
            stream.write("\n")
    return int(bool(result["failed"] or result["missing_csv"] or result["missing_rows"]))


if __name__ == "__main__":
    raise SystemExit(main())
