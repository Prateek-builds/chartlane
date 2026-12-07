# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from tools.reference_workbook import compare, simulate
from tests.parity import cases
from tests.parity.case import R


def test_compare_round_trip_perturb_and_missing_csv(tmp_path, monkeypatch):
    catalog = [
        R("refwb.n", "[N]", None, ftype="integer"),
        R("refwb.x", "[X]", None, ftype="real"),
        R("refwb.id", "[ID]", None, ftype="integer"),
    ]
    monkeypatch.setattr(cases, "CASES", catalog)
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps([
        {"id": case.id, "csv": case.id + ".csv"} for case in catalog
    ]), encoding="utf-8")

    def run(data_dir, name):
        report = tmp_path / (name + ".md")
        output = tmp_path / (name + ".json")
        status = compare.main([
            "--tableau", str(data_dir), "--manifest", str(manifest),
            "--report", str(report), "--json", str(output),
        ])
        return status, json.loads(output.read_text(encoding="utf-8"))

    clean = tmp_path / "clean"
    simulate.simulate(manifest, clean)
    status, result = run(clean, "clean")
    assert status == 0
    assert result["total"] == result["compared"] == result["passed"] == 3
    assert not result["failed"] and not result["confirm_failed"]

    perturbed = tmp_path / "perturbed"
    target = catalog[0].id
    simulate.simulate(manifest, perturbed, perturb=[target])
    status, result = run(perturbed, "perturbed")
    assert status == 1
    assert [failure["case"] for failure in result["failed"]] == [target]

    missing = catalog[1].id
    (clean / (missing + ".csv")).unlink()
    status, result = run(clean, "missing")
    assert status == 1
    assert result["missing_csv"] == [missing]
