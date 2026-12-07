# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import json
from pathlib import Path

from chartlane.compiler.sheet import compile_sheet
from chartlane.data import store


def test_every_demo_sheet_compiles_with_default_engine(tmp_path, monkeypatch):
    monkeypatch.setenv("CHARTLANE_HOME", str(tmp_path))
    monkeypatch.setenv("CHARTLANE_DEMO_ROWS", "1500")
    store.reset()
    try:
        workbook_path = (
            Path(__file__).resolve().parents[3]
            / "demo"
            / "workbooks"
            / "sample.json"
        )
        with workbook_path.open("r", encoding="utf-8") as handle:
            workbook = json.load(handle)

        assert workbook["sheets"]
        for name, sheet in workbook["sheets"].items():
            result = compile_sheet(workbook, sheet)
            assert result["rows"], "demo sheet {!r} returned no rows".format(name)
            width = len(result["columns"])
            assert width > 0
            assert all(
                len(row) == width for row in result["rows"]
            ), "demo sheet {!r} returned ragged rows".format(name)
            # Also guard against dates, Decimals, and NaN leaking into the API result.
            json.dumps(result, allow_nan=False)
    finally:
        store.reset()
