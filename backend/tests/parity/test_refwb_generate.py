# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import csv
import json
import pathlib
import re
import sys
import zipfile

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from tools.reference_workbook.generate import generate
from tests.parity import cases, table


def test_generate_num_cases(tmp_path):
    only = r"^num\."
    eligible = [c for c in cases.CASES
                if c.tableau and c.kind != "error" and re.search(only, c.id)]
    assert eligible
    try:
        returned = generate(tmp_path, only=only)
    except ImportError as exc:
        pytest.skip("reference TWB builder unavailable: %s" % exc)

    for name in ("ref_facts.csv", "manifest.json", "calcs.csv",
                 "chartlane_reference.twb", "chartlane_reference.twbx"):
        assert (tmp_path / name).is_file()

    expected = []
    for case in eligible:
        sheet = re.sub(r"[^A-Za-z0-9]", "_", case.id)
        expected.append({"case": case.id, "sheet": sheet, "csv": sheet + ".csv",
                         "dims": ["ID"] if case.kind == "row" else list(case.dims),
                         "cols": list(case.cols), "ftype": case.ftype,
                         "confirm": bool(case.confirm), "formula": case.formula})
    assert returned == expected
    manifest = json.loads((tmp_path / "manifest.json").read_text(encoding="utf-8"))
    assert manifest == expected
    facts = (tmp_path / "ref_facts.csv").read_text(encoding="utf-8")
    assert facts == table.csv_text()

    with zipfile.ZipFile(tmp_path / "chartlane_reference.twbx") as archive:
        assert set(archive.namelist()) == {"chartlane_reference.twb", "Data/ref_facts.csv"}
        assert b"Data/ref_facts.csv" in archive.read("chartlane_reference.twb")
        packed_facts = archive.read("Data/ref_facts.csv").decode("utf-8")
        assert packed_facts == table.csv_text()

    with (tmp_path / "calcs.csv").open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        assert reader.fieldnames == ["sheet", "name", "formula", "expected_type"]
        rows = list(reader)
    assert len(rows) == len(eligible)
    assert [r["sheet"] for r in rows] == [e["sheet"] for e in expected]
    assert [r["formula"] for r in rows] == [c.formula for c in eligible]
    assert [r["expected_type"] for r in rows] == [c.ftype or "" for c in eligible]
