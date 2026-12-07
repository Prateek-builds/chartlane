# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
import csv
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))

from tools.reference_workbook import simulate as sim  # noqa: E402


def _read_csv(path):
    assert path.read_bytes().startswith(b"\xef\xbb\xbf")
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.reader(stream))


def test_simulate_csv_and_perturb(tmp_path, monkeypatch):
    row_case = next(case for case in sim.cases.CASES if case.kind == "row")
    view_case = next(
        case for case in sim.cases.CASES if case.kind == "view" and case.dims
    )
    view_dims = list(view_case.dims) + list(view_case.cols)
    leading = tuple("d%d" % i for i in range(len(view_dims)))

    def fake_run(case, engine=None):
        if case.id == row_case.id:
            return [(1, 1234.0), (2, None)], "real"
        return [leading + (7,)], "integer"

    monkeypatch.setattr(sim.runner, "run_case", fake_run)
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps([
        {"id": row_case.id, "csv": "row.csv"},
        {"id": view_case.id, "csv": "view.csv"},
    ]), encoding="utf-8")

    plain = tmp_path / "plain"
    sim.simulate(manifest, plain)
    assert {path.name for path in plain.iterdir()} == {"row.csv", "view.csv"}

    row_rows = _read_csv(plain / "row.csv")
    assert row_rows == [
        ["ID", row_case.id],
        ["1", "1,234"],
        ["2", "Null"],
    ]
    assert '"1,234"' in (plain / "row.csv").read_text(encoding="utf-8-sig")
    assert _read_csv(plain / "view.csv") == [
        view_dims + [view_case.id],
        list(leading) + ["7"],
    ]

    changed_dir = tmp_path / "changed"
    sim.simulate(manifest, changed_dir, perturb=(row_case.id,))
    changed = _read_csv(changed_dir / "row.csv")
    assert changed[1] == ["1", "1,235"]
    assert changed[1][-1] != row_rows[1][-1]
    assert changed[2:] == row_rows[2:]
